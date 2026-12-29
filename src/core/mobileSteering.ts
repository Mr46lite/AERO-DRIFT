import {
  STEERING_DECAY_RATE,
  STEERING_RAMP_UP_SEC,
  type SteeringRampCurve,
} from '../config/mobileConfig';
import { clamp } from './SeededRandom';

export const RAMP_CURVE_EXPONENTS: Record<SteeringRampCurve, number> = {
  linear: 1.0,
  smooth: 1.4,
  snappy: 0.72,
};

export const TOUCH_FOLLOW_RADIUS_PX = 96;
export const TOUCH_FOLLOW_DEADZONE = 0.045;
export const TOUCH_FOLLOW_CURVE_EXP = 1.35;

export function shapeRampProgress(progress: number, curve: SteeringRampCurve): number {
  const p = clamp(progress, 0, 1);
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  return Math.pow(p, RAMP_CURVE_EXPONENTS[curve]);
}

function shapeTouchFollowStick(
  nx: number,
  ny: number,
  invertY: boolean,
): { roll: number; pitch: number } {
  const cx = clamp(nx, -1, 1);
  const cy = clamp(ny, -1, 1);
  const r = Math.hypot(cx, cy);
  if (r <= TOUCH_FOLLOW_DEADZONE || r < 1e-6) {
    return { roll: 0, pitch: 0 };
  }
  const normR = clamp((r - TOUCH_FOLLOW_DEADZONE) / (1 - TOUCH_FOLLOW_DEADZONE), 0, 1);
  const curved = Math.pow(normR, TOUCH_FOLLOW_CURVE_EXP);
  const scale = curved / r;
  const roll = clamp(cx * scale, -1, 1);
  const rawPitch = clamp(cy * scale, -1, 1);
  return {
    roll,
    pitch: invertY ? -rawPitch : rawPitch,
  };
}

interface HeldPointer {
  id: number;
  dir: -1 | 1;
}

/**
 * Progressive hold-and-release axis state machine with true multi-touch pointer tracking.
 * - Pressing tracks `pointerId` independently; simultaneous opposite press adopts last-press-wins.
 * - Holding smoothly ramps magnitude from 0 -> 1 over `rampUpSec` using the selected curve.
 * - Releasing smoothly decays magnitude back to 0 without snapping.
 */
export class ProgressiveAxisState {
  private readonly held: HeldPointer[] = [];
  private holdSec = 0;
  private value = 0;
  private activeDir: -1 | 0 | 1 = 0;

  press(pointerId: number, dir: -1 | 1): void {
    const existingIdx = this.held.findIndex((p) => p.id === pointerId);
    if (existingIdx !== -1) {
      this.held.splice(existingIdx, 1);
    }
    this.held.push({ id: pointerId, dir });
    this.syncActiveDir();
  }

  release(pointerId: number): void {
    const existingIdx = this.held.findIndex((p) => p.id === pointerId);
    if (existingIdx === -1) return;
    this.held.splice(existingIdx, 1);
    this.syncActiveDir();
  }

  private syncActiveDir(): void {
    const nextDir: -1 | 0 | 1 = this.held.length > 0 ? this.held[this.held.length - 1].dir : 0;
    if (nextDir !== this.activeDir) {
      if (nextDir !== 0 && nextDir === Math.sign(this.value)) {
        // Continue ramping smoothly from current deflection in same direction
        this.holdSec = Math.abs(this.value) * STEERING_RAMP_UP_SEC;
      } else {
        this.holdSec = 0;
      }
      this.activeDir = nextDir;
    }
  }

  getActiveDir(): -1 | 0 | 1 {
    return this.activeDir;
  }

  getValue(): number {
    return this.value;
  }

  getHeldCount(): number {
    return this.held.length;
  }

  step(
    dt: number,
    rampUpSec = STEERING_RAMP_UP_SEC,
    decayRate = STEERING_DECAY_RATE,
    curve: SteeringRampCurve = 'smooth',
  ): number {
    const safeDt = Math.max(0, dt);
    const safeRamp = Math.max(0.05, rampUpSec);

    if (this.activeDir !== 0) {
      // Scale hold progress against configured rampUpSec smoothly
      const prevMag = Math.abs(this.value);
      if (this.holdSec === 0 && prevMag > 0.01 && Math.sign(this.value) === this.activeDir) {
        this.holdSec = prevMag * safeRamp;
      }
      this.holdSec = Math.min(safeRamp, this.holdSec + safeDt);
      const shaped = shapeRampProgress(this.holdSec / safeRamp, curve);
      this.value = this.activeDir * shaped;
    } else if (this.value !== 0) {
      this.value *= Math.exp(-decayRate * safeDt);
      if (Math.abs(this.value) < 0.001) {
        this.value = 0;
      }
      this.holdSec = 0;
    }

    return this.value;
  }

  reset(): void {
    this.held.length = 0;
    this.holdSec = 0;
    this.value = 0;
    this.activeDir = 0;
  }
}

export interface MobileSteeringOutput {
  pitch: number;
  roll: number;
  boost: boolean;
  brake: boolean;
}

export interface TouchFollowReticle {
  active: boolean;
  anchorX: number;
  anchorY: number;
  currentX: number;
  currentY: number;
  normX: number;
  normY: number;
}

/**
 * Coordinates independent multi-touch controls for both mobile control modes:
 * - Mode B (4-Button Tap-Play): horizontal roll axis + vertical pitch axis with progressive hold/decay
 * - Mode A (Touch-Follow): drag-anywhere anchor-relative virtual stick with deadzone + decay
 * - Shared independent action button sets for Boost and Brake
 */
export class MobileSteeringController {
  readonly horizontal = new ProgressiveAxisState(); // -1 Left, +1 Right (roll)
  readonly vertical = new ProgressiveAxisState(); // -1 Down, +1 Up (pitch)

  private readonly boostPointers = new Set<number>();
  private readonly brakePointers = new Set<number>();

  // Mode A: Touch-Follow anchor-relative steering state
  private followPointerId: number | null = null;
  private followAnchorX = 0;
  private followAnchorY = 0;
  private followCurrentX = 0;
  private followCurrentY = 0;
  private followTargetX = 0;
  private followTargetY = 0;
  private followSmoothX = 0;
  private followSmoothY = 0;

  // Output values after last step()
  roll = 0;
  pitch = 0;

  pressLeft(pointerId: number): void {
    this.horizontal.press(pointerId, -1);
  }

  pressRight(pointerId: number): void {
    this.horizontal.press(pointerId, 1);
  }

  releaseHorizontal(pointerId: number): void {
    this.horizontal.release(pointerId);
  }

  pressUp(pointerId: number): void {
    this.vertical.press(pointerId, 1);
  }

  pressDown(pointerId: number): void {
    this.vertical.press(pointerId, -1);
  }

  releaseVertical(pointerId: number): void {
    this.vertical.release(pointerId);
  }

  setBoostPointer(pointerId: number, active: boolean): void {
    if (active) this.boostPointers.add(pointerId);
    else this.boostPointers.delete(pointerId);
  }

  setBrakePointer(pointerId: number, active: boolean): void {
    if (active) this.brakePointers.add(pointerId);
    else this.brakePointers.delete(pointerId);
  }

  isBoostActive(): boolean {
    return this.boostPointers.size > 0;
  }

  isBrakeActive(): boolean {
    return this.brakePointers.size > 0;
  }

  startTouchFollow(pointerId: number, clientX: number, clientY: number): boolean {
    if (this.followPointerId !== null && this.followPointerId !== pointerId) {
      return false;
    }
    this.followPointerId = pointerId;
    this.followAnchorX = clientX;
    this.followAnchorY = clientY;
    this.followCurrentX = clientX;
    this.followCurrentY = clientY;
    this.followTargetX = 0;
    this.followTargetY = 0;
    return true;
  }

  moveTouchFollow(
    pointerId: number,
    clientX: number,
    clientY: number,
    radiusPx = TOUCH_FOLLOW_RADIUS_PX,
  ): void {
    if (this.followPointerId !== pointerId) return;
    this.followCurrentX = clientX;
    this.followCurrentY = clientY;
    const safeR = Math.max(24, radiusPx);
    // Drag right -> +normX (+roll right); Drag UP -> +normY (+pitch up)
    const rawX = (clientX - this.followAnchorX) / safeR;
    const rawY = (this.followAnchorY - clientY) / safeR;
    const len = Math.hypot(rawX, rawY);
    if (len > 1) {
      this.followTargetX = rawX / len;
      this.followTargetY = rawY / len;
    } else {
      this.followTargetX = rawX;
      this.followTargetY = rawY;
    }
  }

  endTouchFollow(pointerId?: number): void {
    if (pointerId !== undefined && this.followPointerId !== pointerId) return;
    this.followPointerId = null;
    this.followTargetX = 0;
    this.followTargetY = 0;
  }

  getTouchFollowReticle(): TouchFollowReticle {
    return {
      active: this.followPointerId !== null,
      anchorX: this.followAnchorX,
      anchorY: this.followAnchorY,
      currentX: this.followCurrentX,
      currentY: this.followCurrentY,
      normX: this.followSmoothX,
      normY: this.followSmoothY,
    };
  }

  step(
    dt: number,
    opts: {
      curve?: SteeringRampCurve;
      rampUpSec?: number;
      decayRate?: number;
      invertY?: boolean;
    } = {},
  ): MobileSteeringOutput {
    const safeDt = Math.max(0.0001, dt);
    const curve = opts.curve ?? 'smooth';
    const rampUpSec = opts.rampUpSec ?? STEERING_RAMP_UP_SEC;
    const decayRate = opts.decayRate ?? STEERING_DECAY_RATE;
    const invertY = opts.invertY ?? false;

    // 4-Button Tap-Play progressive axes
    const btnRoll = this.horizontal.step(safeDt, rampUpSec, decayRate, curve);
    const rawBtnPitch = this.vertical.step(safeDt, rampUpSec, decayRate, curve);
    const btnPitch = invertY ? -rawBtnPitch : rawBtnPitch;

    // Touch-Follow drag-anywhere smoothing & decay
    const followActive = this.followPointerId !== null;
    const goalX = followActive ? this.followTargetX : 0;
    const goalY = followActive ? this.followTargetY : 0;
    const rate = followActive ? 22 : 9.5;
    const alpha = 1 - Math.exp(-rate * safeDt);
    this.followSmoothX += (goalX - this.followSmoothX) * alpha;
    this.followSmoothY += (goalY - this.followSmoothY) * alpha;
    if (Math.abs(this.followSmoothX) < 1e-3) this.followSmoothX = 0;
    if (Math.abs(this.followSmoothY) < 1e-3) this.followSmoothY = 0;

    const followShaped = shapeTouchFollowStick(this.followSmoothX, this.followSmoothY, invertY);

    this.roll = clamp(btnRoll + followShaped.roll, -1, 1);
    this.pitch = clamp(btnPitch + followShaped.pitch, -1, 1);

    return {
      roll: this.roll,
      pitch: this.pitch,
      boost: this.isBoostActive(),
      brake: this.isBrakeActive(),
    };
  }

  reset(): void {
    this.horizontal.reset();
    this.vertical.reset();
    this.boostPointers.clear();
    this.brakePointers.clear();
    this.followPointerId = null;
    this.followTargetX = 0;
    this.followTargetY = 0;
    this.followSmoothX = 0;
    this.followSmoothY = 0;
    this.roll = 0;
    this.pitch = 0;
  }
}
