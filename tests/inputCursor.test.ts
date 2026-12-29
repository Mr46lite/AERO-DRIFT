import { describe, expect, it } from 'vitest';
import {
  CURSOR_DEADZONE,
  InputManager,
  shapeCursorStick,
} from '../src/core/InputManager';

function makeCanvas(width = 1000, height = 800): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width,
      height,
      right: width,
      bottom: height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  return canvas;
}

function pointerEvt(
  type: string,
  opts: {
    pointerType?: string;
    clientX?: number;
    clientY?: number;
    button?: number;
    buttons?: number;
  } = {},
): Event {
  const e = new Event(type, { bubbles: true, cancelable: true }) as unknown as Record<string, unknown>;
  e.pointerType = opts.pointerType ?? 'mouse';
  e.clientX = opts.clientX ?? 500;
  e.clientY = opts.clientY ?? 400;
  e.button = opts.button ?? 0;
  e.buttons = opts.buttons ?? 0;
  return e as unknown as Event;
}

describe('InputManager Desktop Cursor Flight & v5 Precision Guards', () => {
  it('applies 4.5% deadzone, pow(1.35) curve, cursor up = pitch up, and Invert Y', () => {
    expect(shapeCursorStick(CURSOR_DEADZONE * 0.8, 0, false)).toEqual({ roll: 0, pitch: 0 });
    expect(shapeCursorStick(0, CURSOR_DEADZONE * 0.9, false)).toEqual({ roll: 0, pitch: 0 });

    const up = shapeCursorStick(0, 0.5, false);
    expect(up.pitch).toBeGreaterThan(0);
    expect(up.roll).toBe(0);

    const upInverted = shapeCursorStick(0, 0.5, true);
    expect(upInverted.pitch).toBeCloseTo(-up.pitch, 6);

    const full = shapeCursorStick(1, 0, false);
    expect(full.roll).toBeCloseTo(1, 5);
  });

  it('ignores non-mouse pointerType, suppresses cursor on keyboard axis until >= 10px motion, and decays smoothly over HUD', () => {
    const canvas = makeCanvas(1000, 800);
    const hudBtn = document.createElement('button');
    document.body.append(canvas, hudBtn);

    const input = new InputManager(true);
    input.attach(canvas);

    // Touch pointermove must be ignored
    canvas.dispatchEvent(pointerEvt('pointermove', { pointerType: 'touch', clientX: 900, clientY: 100 }));
    expect(input.pollFlightState(0.1).roll).toBe(0);

    // Mouse moves upper-right on canvas -> +roll, +pitch
    canvas.dispatchEvent(pointerEvt('pointermove', { pointerType: 'mouse', clientX: 800, clientY: 200 }));
    for (let i = 0; i < 10; i++) input.pollFlightState(0.05);
    const state1 = input.pollFlightState(0.05);
    expect(state1.roll).toBeGreaterThan(0.2);
    expect(state1.pitch).toBeGreaterThan(0.2);

    // Hovering HUD button triggers smooth deflection decay rather than freezing
    hudBtn.dispatchEvent(pointerEvt('pointermove', { pointerType: 'mouse', clientX: 900, clientY: 50 }));
    const beforeDecay = input.reticleState.normX;
    input.pollFlightState(0.05);
    const afterDecay = input.reticleState.normX;
    expect(Math.abs(afterDecay)).toBeLessThan(Math.abs(beforeDecay));

    // Keyboard axis press suppresses cursor until >= 10px motion after release
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA' }));
    expect(input.isCursorSuppressed()).toBe(true);

    // Small 5px jitter stays suppressed
    canvas.dispatchEvent(pointerEvt('pointermove', { pointerType: 'mouse', clientX: 904, clientY: 52 }));
    expect(input.isCursorSuppressed()).toBe(true);

    // >= 10px movement resumes cursor flight
    canvas.dispatchEvent(pointerEvt('pointermove', { pointerType: 'mouse', clientX: 920, clientY: 50 }));
    expect(input.isCursorSuppressed()).toBe(false);

    input.detach();
    canvas.remove();
    hudBtn.remove();
  });

  it('preserves RMB mouseBoost across LMB click/release and clears on RMB release, pointercancel, or blur', () => {
    const canvas = makeCanvas();
    document.body.append(canvas);
    const input = new InputManager(true);
    input.attach(canvas);

    // Hold RMB boost
    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'mouse', button: 2, buttons: 2 }));
    expect(input.pollFlightState().boost).toBe(true);

    // Click LMB mid-boost (e.button === 0, e.buttons still has bit 2 set!)
    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'mouse', button: 0, buttons: 3 }));
    expect(input.actions.cursorPrimaryClick).toBe(true);
    window.dispatchEvent(pointerEvt('pointerup', { pointerType: 'mouse', button: 0, buttons: 2 }));
    // Boost MUST remain active!
    expect(input.mouseBoost).toBe(true);
    expect(input.pollFlightState().boost).toBe(true);

    // Releasing RMB (even over HUD/window) clears boost cleanly
    window.dispatchEvent(pointerEvt('pointerup', { pointerType: 'mouse', button: 2, buttons: 0 }));
    expect(input.mouseBoost).toBe(false);

    // W3C chorded press: holding RMB emits pointermove (buttons: 3) for LMB, NOT pointerdown
    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'mouse', button: 2, buttons: 2 }));
    input.clearActions();
    canvas.dispatchEvent(pointerEvt('pointermove', { pointerType: 'mouse', button: 0, buttons: 3 }));
    expect(input.actions.cursorPrimaryClick).toBe(true);
    expect(input.mouseBoost).toBe(true);
    // Releasing chorded LMB emits pointermove (buttons: 2) -> keeps boost active!
    canvas.dispatchEvent(pointerEvt('pointermove', { pointerType: 'mouse', button: 0, buttons: 2 }));
    expect(input.mouseBoost).toBe(true);
    // Releasing RMB clears boost cleanly
    window.dispatchEvent(pointerEvt('pointerup', { pointerType: 'mouse', button: 2, buttons: 0 }));
    expect(input.mouseBoost).toBe(false);

    // pointercancel and blur unconditionally clear mouseBoost
    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'mouse', button: 2, buttons: 2 }));
    expect(input.mouseBoost).toBe(true);
    window.dispatchEvent(pointerEvt('pointercancel', { pointerType: 'mouse' }));
    expect(input.mouseBoost).toBe(false);

    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'mouse', button: 2, buttons: 2 }));
    window.dispatchEvent(new Event('blur'));
    expect(input.mouseBoost).toBe(false);

    input.detach();
    canvas.remove();
  });

  it('gates pointerdown, wheel, and contextmenu when cursorEnabled is false (V toggle)', () => {
    const canvas = makeCanvas();
    document.body.append(canvas);
    const input = new InputManager(true);
    input.attach(canvas);

    // Wheel adjusts throttle using Math.sign(deltaY) and guards smooth-trackpad bursts
    const wheelZero = new WheelEvent('wheel', { deltaY: 0, cancelable: true });
    canvas.dispatchEvent(wheelZero);
    expect(wheelZero.defaultPrevented).toBe(false);

    const wheelSmall1 = new WheelEvent('wheel', { deltaY: -8, cancelable: true });
    const wheelSmall2 = new WheelEvent('wheel', { deltaY: -8, cancelable: true });
    canvas.dispatchEvent(wheelSmall1);
    canvas.dispatchEvent(wheelSmall2); // within 45ms burst guard -> ignored
    expect(wheelSmall1.defaultPrevented).toBe(true);
    expect(input.consumeWheelThrottle()).toBeCloseTo(0.05, 5);

    // Yaw keys (KeyE/KeyZ) also suppress cursor until wake movement
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE' }));
    expect(input.isCursorSuppressed()).toBe(true);

    // clearCursorActions(true) clears mouseBoost safely
    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'mouse', button: 2, buttons: 2 }));
    expect(input.mouseBoost).toBe(true);
    input.clearCursorActions(true);
    expect(input.mouseBoost).toBe(false);

    // Toggle cursor OFF
    input.setCursorEnabled(false);

    const wheelOff = new WheelEvent('wheel', { deltaY: -120, cancelable: true });
    canvas.dispatchEvent(wheelOff);
    expect(wheelOff.defaultPrevented).toBe(false);
    expect(input.consumeWheelThrottle()).toBe(0);

    const ctxOff = new MouseEvent('contextmenu', { cancelable: true });
    canvas.dispatchEvent(ctxOff);
    expect(ctxOff.defaultPrevented).toBe(false);

    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 }));
    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'mouse', button: 2, buttons: 2 }));
    expect(input.actions.cursorPrimaryClick).toBe(false);
    expect(input.mouseBoost).toBe(false);

    input.detach();
    canvas.remove();
  });

  it('handles reverse chorded LMB->RMB clicks and ignores non-mouse pointer events', () => {
    const canvas = makeCanvas();
    document.body.append(canvas);
    const input = new InputManager(true);
    input.attach(canvas);

    // Hold LMB first
    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 }));
    expect(input.actions.cursorPrimaryClick).toBe(true);
    input.clearActions();

    // Non-mouse touch/pen events must never mutate prevMouseButtons or mouseBoost
    canvas.dispatchEvent(pointerEvt('pointermove', { pointerType: 'touch', buttons: 3 }));
    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'pen', button: 2, buttons: 2 }));
    window.dispatchEvent(pointerEvt('pointerup', { pointerType: 'touch', button: 2, buttons: 0 }));
    expect(input.mouseBoost).toBe(false);

    // Now press RMB while LMB is held -> W3C emits pointermove with buttons: 3
    canvas.dispatchEvent(pointerEvt('pointermove', { pointerType: 'mouse', button: 2, buttons: 3 }));
    expect(input.mouseBoost).toBe(true);
    expect(input.pollFlightState().boost).toBe(true);

    // Release LMB first (buttons: 2) -> boost MUST remain active
    window.dispatchEvent(pointerEvt('pointerup', { pointerType: 'mouse', button: 0, buttons: 2 }));
    expect(input.mouseBoost).toBe(true);

    // Release RMB -> clears boost cleanly
    window.dispatchEvent(pointerEvt('pointerup', { pointerType: 'mouse', button: 2, buttons: 0 }));
    expect(input.mouseBoost).toBe(false);

    input.detach();
    canvas.remove();
  });

  it('clears held mouseBoost, prevMouseButtons, and cursor offset across resize and matchMedia changes', () => {
    const canvas = makeCanvas();
    document.body.append(canvas);

    const origWidth = window.innerWidth;
    const origMatchMedia = window.matchMedia;
    let fineMatches = true;
    const listenerBox: { cb: (() => void) | null } = { cb: null };
    let removedListener = false;

    window.matchMedia = ((query: string) =>
      ({
        matches: query.includes('pointer: fine') ? fineMatches : false,
        media: query,
        addEventListener: (_type: string, cb: () => void) => {
          if (query.includes('pointer: fine')) listenerBox.cb = cb;
        },
        removeEventListener: (_type: string, cb: () => void) => {
          if (query.includes('pointer: fine') && listenerBox.cb === cb) removedListener = true;
        },
      }) as unknown as MediaQueryList);

    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    const input = new InputManager();
    input.attach(canvas);
    expect(input.isDesktopPointer).toBe(true);

    // Park offset and hold RMB boost
    canvas.dispatchEvent(pointerEvt('pointermove', { pointerType: 'mouse', clientX: 850, clientY: 150, buttons: 2 }));
    canvas.dispatchEvent(pointerEvt('pointerdown', { pointerType: 'mouse', button: 2, buttons: 2 }));
    input.pollFlightState(0.1);
    expect(input.mouseBoost).toBe(true);
    expect(Math.abs(input.reticleState.normX)).toBeGreaterThan(0.1);

    // Resize to mobile width (500px) -> clears boost & reticle offset
    Object.defineProperty(window, 'innerWidth', { value: 500, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(input.isDesktopPointer).toBe(false);
    expect(input.cursorEnabled).toBe(false);
    expect(input.mouseBoost).toBe(false);
    expect(input.reticleState.normX).toBe(0);

    // Resize back to desktop (1440px) -> must NOT resurrect boost or stale offset
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(input.isDesktopPointer).toBe(true);
    expect(input.cursorEnabled).toBe(true);
    expect(input.mouseBoost).toBe(false);
    expect(input.pollFlightState(0.05).boost).toBe(false);

    // Hybrid device matchMedia change toggles pointer mode cleanly
    fineMatches = false;
    listenerBox.cb?.();
    expect(input.isDesktopPointer).toBe(false);
    fineMatches = true;
    listenerBox.cb?.();
    expect(input.isDesktopPointer).toBe(true);

    input.detach();
    expect(removedListener).toBe(true);

    Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
    window.matchMedia = origMatchMedia;
    canvas.remove();
  });
});
