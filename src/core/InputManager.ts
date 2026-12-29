import type { FlightInputState } from '../physics/FlightPhysics';
import {
  detectCompactLandscapeViewport,
  isCapacitorNativeRuntime,
  type SteeringRampCurve,
} from '../config/mobileConfig';
import { MobileSteeringController } from './mobileSteering';
import { clamp } from './SeededRandom';

export interface DiscreteActions {
  toggleSwarm: boolean;
  fireSwarm: boolean;
  cursorPrimaryClick: boolean;
  togglePause: boolean;
  restart: boolean;
  toggleAudio: boolean;
  toggleCursor: boolean;
  resetToCheckpoint: boolean;
}

export interface CursorReticleState {
  visible: boolean;
  /** Normalized horizontal deflection (-1..1, +right) */
  normX: number;
  /** Normalized vertical deflection (-1..1, +up) */
  normY: number;
  /** Shaped roll output (-1..1) */
  roll: number;
  /** Shaped pitch output (-1..1) */
  pitch: number;
  suppressed: boolean;
  overUi: boolean;
}

export const CURSOR_DEADZONE = 0.045; // 4.5% radial deadzone
export const CURSOR_CURVE_EXP = 1.35;
export const KEYBOARD_PARK_THRESHOLD_PX = 10;
export const WHEEL_BURST_COOLDOWN_MS = 45;

const KEYBOARD_AXIS_CODES = new Set<string>([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyE',
  'KeyZ',
]);

export function detectDesktopFinePointer(): boolean {
  if (typeof window === 'undefined') return false;
  if (isCapacitorNativeRuntime() || detectCompactLandscapeViewport()) return false;
  const isFine =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: fine)').matches
      : false;
  return isFine && window.innerWidth > 768;
}

/**
 * Pure virtual-stick shaping math: 4.5% radial deadzone + pow(1.35) response curve.
 * Input: nx (-1..1, +right), ny (-1..1, +up).
 * Output: roll (+right), pitch (+up, flipped when invertY is true).
 */
export function shapeCursorStick(
  nx: number,
  ny: number,
  invertY: boolean,
): { roll: number; pitch: number } {
  const cx = clamp(nx, -1, 1);
  const cy = clamp(ny, -1, 1);
  const r = Math.hypot(cx, cy);
  if (r <= CURSOR_DEADZONE || r < 1e-6) {
    return { roll: 0, pitch: 0 };
  }
  const normR = clamp((r - CURSOR_DEADZONE) / (1 - CURSOR_DEADZONE), 0, 1);
  const curved = Math.pow(normR, CURSOR_CURVE_EXP);
  const scale = curved / r;
  const roll = clamp(cx * scale, -1, 1);
  const rawPitch = clamp(cy * scale, -1, 1);
  return {
    roll,
    pitch: invertY ? -rawPitch : rawPitch,
  };
}

/**
 * Zero-allocation input manager merging keyboard, desktop virtual-stick cursor flight,
 * and mobile touch controls.
 * Implements all v5 precision guards:
 * - pointerType === 'mouse' filtering
 * - window-level pointermove/pointerup/pointercancel/blur with smooth UI-hover decay
 * - keyboard axis override suppressed until >= 10px mouse movement from parked anchor
 * - RMB boost release guard: e.button === 2 || (e.buttons & 2) === 0
 * - cursorEnabled gating on pointerdown, wheel (rate-normalized), and contextmenu
 * - exclusive cursorPrimaryClick arm-then-fire & clean action clearing
 */
export class InputManager {
  private readonly keys = new Set<string>();
  private canvasEl: HTMLElement | null = null;

  readonly flightState: FlightInputState = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttleDelta: 0,
    boost: false,
    brake: false,
  };

  readonly actions: DiscreteActions = {
    toggleSwarm: false,
    fireSwarm: false,
    cursorPrimaryClick: false,
    togglePause: false,
    restart: false,
    toggleAudio: false,
    toggleCursor: false,
    resetToCheckpoint: false,
  };

  readonly reticleState: CursorReticleState = {
    visible: false,
    normX: 0,
    normY: 0,
    roll: 0,
    pitch: 0,
    suppressed: false,
    overUi: false,
  };

  // Virtual touch controls updated from TouchControls.tsx (kept for backward compatibility)
  touchPitch = 0;
  touchRoll = 0;
  touchBoost = false;
  touchBrake = false;

  // Dual-mode mobile steering controller (Mode A Touch-Follow & Mode B 4-Button Tap-Play)
  readonly mobileSteering = new MobileSteeringController();
  steeringRampCurve: SteeringRampCurve = 'smooth';
  mobileAutoThrottle = false;
  mobileUiActive = false;

  // Desktop Cursor Flight state
  isDesktopPointer: boolean;
  cursorEnabled: boolean;
  invertY = false;
  mouseBoost = false;
  private readonly pointerLockedOverride: boolean;

  private targetNormX = 0;
  private targetNormY = 0;
  private smoothedNormX = 0;
  private smoothedNormY = 0;
  private cursorOverUi = false;
  private cursorSuppressedByKeyboard = false;
  private parkedAnchorSet = false;
  private parkedX = 0;
  private parkedY = 0;
  private lastClientX = 0;
  private lastClientY = 0;
  private hasPointerPos = false;
  private wheelThrottleAccum = 0;
  private lastWheelMs = -Infinity;
  private prevMouseButtons = 0;

  private pointerMediaQuery: MediaQueryList | null = null;

  constructor(desktopFineOverride?: boolean) {
    this.pointerLockedOverride = desktopFineOverride !== undefined;
    this.isDesktopPointer = desktopFineOverride ?? detectDesktopFinePointer();
    this.cursorEnabled = this.isDesktopPointer;
  }

  private readonly refreshPointerMode = (): void => {
    if (this.pointerLockedOverride) return;
    const nextDesktop = this.mobileUiActive ? false : detectDesktopFinePointer();
    if (nextDesktop !== this.isDesktopPointer) {
      this.isDesktopPointer = nextDesktop;
      this.setCursorEnabled(nextDesktop);
    }
  };

  private readonly onResize = (): void => {
    this.refreshPointerMode();
  };

  private readonly onPointerMediaChange = (): void => {
    this.refreshPointerMode();
  };

  private hasKeyboardAxisHeld(): boolean {
    for (const code of KEYBOARD_AXIS_CODES) {
      if (this.keys.has(code)) return true;
    }
    return false;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Backspace'
    ) {
      e.preventDefault();
    }

    if (KEYBOARD_AXIS_CODES.has(code)) {
      if (!this.cursorSuppressedByKeyboard) {
        this.cursorSuppressedByKeyboard = true;
        if (this.hasPointerPos) {
          this.parkedX = this.lastClientX;
          this.parkedY = this.lastClientY;
          this.parkedAnchorSet = true;
        } else {
          this.parkedAnchorSet = false;
        }
      }
      this.targetNormX = 0;
      this.targetNormY = 0;
    }

    if (!e.repeat) {
      if (code === 'KeyQ') this.actions.toggleSwarm = true;
      else if (code === 'KeyF' || code === 'Space') this.actions.fireSwarm = true;
      else if (code === 'Escape' || code === 'KeyP') this.actions.togglePause = true;
      else if (code === 'KeyR') this.actions.restart = true;
      else if (code === 'KeyM') this.actions.toggleAudio = true;
      else if (code === 'KeyV') this.actions.toggleCursor = true;
      else if (code === 'Backspace') this.actions.resetToCheckpoint = true;
    }
    this.keys.add(code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;

    // Detect W3C chorded button presses (e.g. LMB pressed while RMB is held emits pointermove, not pointerdown)
    const prevLmb = (this.prevMouseButtons & 1) !== 0;
    const currLmb = (e.buttons & 1) !== 0;
    const prevRmb = (this.prevMouseButtons & 2) !== 0;
    const currRmb = (e.buttons & 2) !== 0;
    this.prevMouseButtons = e.buttons;
    const overCanvasNow = this.canvasEl ? e.target === this.canvasEl : true;
    if (this.cursorEnabled && overCanvasNow) {
      if (!prevLmb && currLmb) this.actions.cursorPrimaryClick = true;
      if (!prevRmb && currRmb) this.mouseBoost = true;
    }
    if (this.mouseBoost && !currRmb && prevRmb) {
      this.mouseBoost = false;
    }

    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;
    this.hasPointerPos = true;

    if (!this.cursorEnabled) {
      this.targetNormX = 0;
      this.targetNormY = 0;
      return;
    }

    if (this.cursorSuppressedByKeyboard) {
      if (!this.parkedAnchorSet) {
        this.parkedX = e.clientX;
        this.parkedY = e.clientY;
        this.parkedAnchorSet = true;
        return;
      }
      const movedPx = Math.hypot(e.clientX - this.parkedX, e.clientY - this.parkedY);
      if (movedPx < KEYBOARD_PARK_THRESHOLD_PX || this.hasKeyboardAxisHeld()) {
        return;
      }
      this.cursorSuppressedByKeyboard = false;
      this.parkedAnchorSet = false;
    }

    const overCanvas = this.canvasEl ? e.target === this.canvasEl : true;
    this.cursorOverUi = !overCanvas;
    if (!overCanvas) {
      // Smooth deflection decay when hovering HUD pills / GFX drawer
      this.targetNormX = 0;
      this.targetNormY = 0;
      return;
    }

    const rect = this.canvasEl
      ? this.canvasEl.getBoundingClientRect()
      : { left: 0, top: 0, width: window.innerWidth || 1, height: window.innerHeight || 1 };
    const halfW = Math.max(1, rect.width * 0.5);
    const halfH = Math.max(1, rect.height * 0.5);
    const cx = rect.left + halfW;
    const cy = rect.top + halfH;

    // Cursor right -> +normX (+roll right); Cursor UP -> +normY (+pitch up)
    this.targetNormX = clamp((e.clientX - cx) / halfW, -1, 1);
    this.targetNormY = clamp((cy - e.clientY) / halfH, -1, 1);
  };

  private readonly onCanvasPointerDown = (e: PointerEvent): void => {
    if (!this.cursorEnabled || e.pointerType !== 'mouse') return;
    this.prevMouseButtons = e.buttons;
    if (e.button === 2) {
      this.mouseBoost = true;
    } else if (e.button === 0) {
      this.actions.cursorPrimaryClick = true;
    }
  };

  private readonly onWindowPointerUp = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;
    this.prevMouseButtons = e.buttons;
    // Release mouseBoost ONLY when RMB itself is released or RMB bit (2) is cleared
    if (this.mouseBoost && (e.button === 2 || (e.buttons & 2) === 0)) {
      this.mouseBoost = false;
    }
  };

  private readonly onWindowPointerCancel = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') {
      // Release only the cancelled pointer so multi-touch buttons stay independent
      this.mobileSteering.releaseHorizontal(e.pointerId);
      this.mobileSteering.releaseVertical(e.pointerId);
      this.mobileSteering.setBoostPointer(e.pointerId, false);
      this.mobileSteering.setBrakePointer(e.pointerId, false);
      this.mobileSteering.endTouchFollow(e.pointerId);
      return;
    }
    this.prevMouseButtons = 0;
    this.mouseBoost = false;
    this.cursorOverUi = true;
    this.targetNormX = 0;
    this.targetNormY = 0;
    this.clearCursorActions();
  };

  private readonly onCanvasWheel = (e: WheelEvent): void => {
    if (!this.cursorEnabled || e.deltaY === 0) return;
    e.preventDefault();
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastWheelMs < WHEEL_BURST_COOLDOWN_MS) return; // Smooth trackpad burst guard
    this.lastWheelMs = now;
    // Scroll up (-deltaY) increases throttle; Math.sign prevents trackpad spikes
    this.wheelThrottleAccum = clamp(this.wheelThrottleAccum - Math.sign(e.deltaY) * 0.05, -0.35, 0.35);
  };

  private readonly onCanvasContextMenu = (e: MouseEvent): void => {
    if (!this.cursorEnabled) return;
    e.preventDefault();
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.prevMouseButtons = 0;
    this.mouseBoost = false;
    this.cursorOverUi = true;
    this.targetNormX = 0;
    this.targetNormY = 0;
    this.smoothedNormX = 0;
    this.smoothedNormY = 0;
    this.resetMobileInputs();
    this.clearCursorActions();
  };

  attach(canvasEl?: HTMLElement): void {
    this.canvasEl = canvasEl ?? null;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerCancel);
    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(pointer: fine)');
      if (mq && typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', this.onPointerMediaChange);
        this.pointerMediaQuery = mq;
      }
    }

    if (this.canvasEl) {
      this.canvasEl.addEventListener('pointerdown', this.onCanvasPointerDown);
      this.canvasEl.addEventListener('wheel', this.onCanvasWheel, { passive: false });
      this.canvasEl.addEventListener('contextmenu', this.onCanvasContextMenu);
    }
  }

  detach(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerCancel);
    if (this.pointerMediaQuery && typeof this.pointerMediaQuery.removeEventListener === 'function') {
      this.pointerMediaQuery.removeEventListener('change', this.onPointerMediaChange);
    }
    this.pointerMediaQuery = null;

    if (this.canvasEl) {
      this.canvasEl.removeEventListener('pointerdown', this.onCanvasPointerDown);
      this.canvasEl.removeEventListener('wheel', this.onCanvasWheel);
      this.canvasEl.removeEventListener('contextmenu', this.onCanvasContextMenu);
      this.canvasEl = null;
    }
  }

  setCursorEnabled(enabled: boolean): void {
    this.cursorEnabled = enabled;
    this.clearCursorActions(!enabled);
    if (!enabled) {
      this.mouseBoost = false;
      this.prevMouseButtons = 0;
      this.targetNormX = 0;
      this.targetNormY = 0;
      this.smoothedNormX = 0;
      this.smoothedNormY = 0;
      this.reticleState.visible = false;
      this.reticleState.normX = 0;
      this.reticleState.normY = 0;
      this.reticleState.roll = 0;
      this.reticleState.pitch = 0;
      this.cursorSuppressedByKeyboard = false;
      this.parkedAnchorSet = false;
    }
  }

  toggleCursorEnabled(): boolean {
    this.setCursorEnabled(!this.cursorEnabled);
    return this.cursorEnabled;
  }

  setInvertY(invert: boolean): void {
    this.invertY = invert;
  }

  toggleInvertY(): boolean {
    this.invertY = !this.invertY;
    return this.invertY;
  }

  resetMobileInputs(): void {
    this.mobileSteering.reset();
    this.touchPitch = 0;
    this.touchRoll = 0;
    this.touchBoost = false;
    this.touchBrake = false;
  }

  setMobileUiActive(active: boolean): void {
    if (this.mobileUiActive === active) return;
    this.mobileUiActive = active;
    if (active) {
      this.setCursorEnabled(false);
    } else {
      this.resetMobileInputs();
      if (!this.pointerLockedOverride) {
        const nextDesktop = detectDesktopFinePointer();
        this.isDesktopPointer = nextDesktop;
        this.setCursorEnabled(nextDesktop);
      }
    }
  }

  clearCursorActions(clearBoost = false): void {
    this.actions.cursorPrimaryClick = false;
    this.wheelThrottleAccum = 0;
    if (clearBoost) {
      this.mouseBoost = false;
      this.prevMouseButtons = 0;
    }
  }

  consumeWheelThrottle(): number {
    const delta = this.wheelThrottleAccum;
    this.wheelThrottleAccum = 0;
    return delta;
  }

  queueToggleSwarm(): void {
    this.actions.toggleSwarm = true;
  }

  queueFireSwarm(): void {
    this.actions.fireSwarm = true;
  }

  isCursorSuppressed(): boolean {
    return this.cursorSuppressedByKeyboard;
  }

  isCursorOverUi(): boolean {
    return this.cursorOverUi;
  }

  pollFlightState(dt = 1 / 60): FlightInputState {
    const k = this.keys;
    let kbPitch = 0;
    if (k.has('KeyS') || k.has('ArrowDown')) kbPitch += 1; // pull up
    if (k.has('KeyW') || k.has('ArrowUp')) kbPitch -= 1; // nose down

    let kbRoll = 0;
    if (k.has('KeyD') || k.has('ArrowRight')) kbRoll += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) kbRoll -= 1;

    let yaw = 0;
    if (k.has('KeyE')) yaw += 1;
    if (k.has('KeyZ')) yaw -= 1;

    let throttleDelta = 0;
    if (k.has('Equal') || k.has('NumpadAdd')) throttleDelta += 1;
    if (k.has('Minus') || k.has('NumpadSubtract')) throttleDelta -= 1;

    // Smoothly track or decay cursor virtual-stick deflection
    const cursorActive = this.cursorEnabled && !this.cursorSuppressedByKeyboard && !this.cursorOverUi;
    const goalX = cursorActive ? this.targetNormX : 0;
    const goalY = cursorActive ? this.targetNormY : 0;
    const followRate = cursorActive ? 22 : 9.5; // Smooth deflection decay over HUD/drawer
    const alpha = 1 - Math.exp(-followRate * Math.max(0.001, dt));
    this.smoothedNormX += (goalX - this.smoothedNormX) * alpha;
    this.smoothedNormY += (goalY - this.smoothedNormY) * alpha;
    if (Math.abs(this.smoothedNormX) < 1e-4) this.smoothedNormX = 0;
    if (Math.abs(this.smoothedNormY) < 1e-4) this.smoothedNormY = 0;

    const shaped = this.cursorEnabled
      ? shapeCursorStick(this.smoothedNormX, this.smoothedNormY, this.invertY)
      : { roll: 0, pitch: 0 };

    const mobileOut = this.mobileSteering.step(dt, {
      curve: this.steeringRampCurve,
      invertY: this.invertY,
    });

    const kbOverride = kbPitch !== 0 || kbRoll !== 0;
    const finalPitch = kbOverride ? kbPitch : shaped.pitch;
    const finalRoll = kbOverride ? kbRoll : shaped.roll;

    this.flightState.pitch = clamp(finalPitch + this.touchPitch + mobileOut.pitch, -1, 1);
    this.flightState.roll = clamp(finalRoll + this.touchRoll + mobileOut.roll, -1, 1);
    this.flightState.yaw = yaw;
    this.flightState.throttleDelta = this.mobileAutoThrottle ? 0 : throttleDelta;
    this.flightState.boost =
      k.has('ShiftLeft') ||
      k.has('ShiftRight') ||
      this.touchBoost ||
      mobileOut.boost ||
      (this.cursorEnabled && this.mouseBoost);
    this.flightState.brake = k.has('ControlLeft') || k.has('KeyC') || this.touchBrake || mobileOut.brake;

    this.reticleState.visible =
      this.cursorEnabled &&
      !this.cursorSuppressedByKeyboard &&
      (Math.abs(this.smoothedNormX) > 0.002 || Math.abs(this.smoothedNormY) > 0.002);
    this.reticleState.normX = this.smoothedNormX;
    this.reticleState.normY = this.smoothedNormY;
    this.reticleState.roll = shaped.roll;
    this.reticleState.pitch = shaped.pitch;
    this.reticleState.suppressed = this.cursorSuppressedByKeyboard;
    this.reticleState.overUi = this.cursorOverUi;

    return this.flightState;
  }

  consumeActions(): DiscreteActions {
    return this.actions;
  }

  clearActions(): void {
    this.actions.toggleSwarm = false;
    this.actions.fireSwarm = false;
    this.actions.cursorPrimaryClick = false;
    this.actions.togglePause = false;
    this.actions.restart = false;
    this.actions.toggleAudio = false;
    this.actions.toggleCursor = false;
    this.actions.resetToCheckpoint = false;
  }
}
