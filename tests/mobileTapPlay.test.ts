import { describe, expect, it } from 'vitest';
import { GRAPHICS_PRESETS } from '../src/config/graphicsPresets';
import {
  DEFAULT_MOBILE_PREFS,
  detectMobileEnvironment,
  loadMobilePrefs,
  resolveEffectiveUiMode,
  saveMobilePrefs,
} from '../src/config/mobileConfig';
import { selectInitialPreset, type GpuCapabilities } from '../src/core/gpuCaps';
import { InputManager } from '../src/core/InputManager';
import {
  MobileSteeringController,
  ProgressiveAxisState,
  shapeRampProgress,
} from '../src/core/mobileSteering';

function makeMockCaps(overrides: Partial<GpuCapabilities>): GpuCapabilities {
  return {
    isWebGL2: true,
    extColorBufferFloat: true,
    extColorBufferHalfFloat: true,
    extFloatLinear: true,
    extHalfFloatLinear: true,
    extParallelShaderCompile: false,
    maxTextureSize: 4096,
    maxAnisotropy: 8,
    rendererString: 'NVIDIA GeForce RTX 4070',
    renderTargetType: 1016,
    heightTextureType: 1016,
    heightNeedsManualBilinear: false,
    heightPackedRgba8: false,
    recommendedPreset: 'high',
    isMobileViewport: false,
    ...overrides,
  };
}

describe('Mobile progressive hold steering & multi-touch independence', () => {
  it('ramps hold strength smoothly and monotonically across linear, smooth, and snappy curves', () => {
    expect(shapeRampProgress(0, 'smooth')).toBe(0);
    expect(shapeRampProgress(1, 'smooth')).toBe(1);
    expect(shapeRampProgress(0.5, 'snappy')).toBeGreaterThan(shapeRampProgress(0.5, 'linear'));
    expect(shapeRampProgress(0.5, 'linear')).toBeGreaterThan(shapeRampProgress(0.5, 'smooth'));

    const axis = new ProgressiveAxisState();
    axis.press(1, 1);

    const samples: number[] = [];
    for (let i = 0; i < 6; i++) {
      samples.push(axis.step(0.08, 0.42, 7.5, 'smooth'));
    }

    expect(samples[0]).toBeGreaterThan(0);
    expect(samples[0]).toBeLessThan(0.5);
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1]);
    }
    expect(samples[samples.length - 1]).toBeCloseTo(1, 5);
  });

  it('smoothly decays back to neutral (0) on release without abrupt one-frame snap', () => {
    const axis = new ProgressiveAxisState();
    axis.press(7, -1);
    for (let i = 0; i < 10; i++) axis.step(0.06, 0.4, 7.5, 'smooth');
    expect(axis.getValue()).toBeCloseTo(-1, 5);

    axis.release(7);
    const afterOneFrame = axis.step(1 / 60, 0.4, 7.5, 'smooth');
    expect(afterOneFrame).toBeLessThan(-0.5);
    expect(afterOneFrame).toBeGreaterThan(-1);

    let finalVal = afterOneFrame;
    for (let i = 0; i < 90; i++) {
      finalVal = axis.step(1 / 60, 0.4, 7.5, 'smooth');
    }
    expect(finalVal).toBe(0);
  });

  it('resolves simultaneous opposing presses via last-press-wins and falls back on release', () => {
    const axis = new ProgressiveAxisState();
    axis.press(1, -1); // Hold left
    expect(axis.getActiveDir()).toBe(-1);
    axis.step(0.3, 0.4, 7.5, 'linear');
    expect(axis.getValue()).toBeLessThan(0);

    axis.press(2, 1); // Also hold right -> switches to +1
    expect(axis.getActiveDir()).toBe(1);
    axis.step(0.25, 0.4, 7.5, 'linear');
    expect(axis.getValue()).toBeGreaterThan(0);

    axis.release(2); // Release right -> falls back to still-held left
    expect(axis.getActiveDir()).toBe(-1);

    axis.release(1);
    expect(axis.getActiveDir()).toBe(0);
  });

  it('keeps horizontal, vertical, boost, and brake pointers fully independent under multi-touch', () => {
    const ctrl = new MobileSteeringController();
    ctrl.pressLeft(101);
    ctrl.pressUp(102);
    ctrl.setBoostPointer(103, true);
    ctrl.setBrakePointer(104, true);

    let out = ctrl.step(0.25, { curve: 'smooth', invertY: false });
    expect(out.roll).toBeLessThan(-0.3);
    expect(out.pitch).toBeGreaterThan(0.3);
    expect(out.boost).toBe(true);
    expect(out.brake).toBe(true);

    // Releasing boost & left MUST NOT disturb vertical pitch or brake
    ctrl.setBoostPointer(103, false);
    ctrl.releaseHorizontal(101);

    out = ctrl.step(0.05, { curve: 'smooth', invertY: false });
    expect(out.boost).toBe(false);
    expect(out.brake).toBe(true);
    expect(out.pitch).toBeGreaterThan(0.45);
    expect(Math.abs(out.roll)).toBeLessThan(1);

    // Invert Y flips vertical pitch output cleanly
    const invOut = ctrl.step(0.01, { curve: 'smooth', invertY: true });
    expect(invOut.pitch).toBeLessThan(0);
  });

  it('supports Mode A Touch-Follow anchor drag, deadzone, invertY, and release decay', () => {
    const ctrl = new MobileSteeringController();
    expect(ctrl.startTouchFollow(201, 200, 200)).toBe(true);
    // Second finger cannot steal active drag steering
    expect(ctrl.startTouchFollow(202, 500, 100)).toBe(false);

    // Drag up-right -> +roll, +pitch
    ctrl.moveTouchFollow(201, 260, 140, 80);
    let out = ctrl.step(0.08, { invertY: false });
    expect(out.roll).toBeGreaterThan(0.2);
    expect(out.pitch).toBeGreaterThan(0.2);

    // Release -> smoothly decays back to 0
    ctrl.endTouchFollow(201);
    const midDecay = ctrl.step(0.05, { invertY: false });
    expect(midDecay.roll).toBeGreaterThan(0);
    expect(midDecay.roll).toBeLessThan(out.roll);

    for (let i = 0; i < 60; i++) out = ctrl.step(0.05, { invertY: false });
    expect(out.roll).toBe(0);
    expect(out.pitch).toBe(0);
  });

  it('integrates mobileSteering cleanly with InputManager and resets cleanly', () => {
    const input = new InputManager(false);
    input.mobileAutoThrottle = true;
    input.steeringRampCurve = 'snappy';

    input.mobileSteering.pressRight(11);
    input.mobileSteering.pressUp(12);
    input.mobileSteering.setBoostPointer(13, true);

    const fs = input.pollFlightState(0.25);
    expect(fs.roll).toBeGreaterThan(0.4);
    expect(fs.pitch).toBeGreaterThan(0.4);
    expect(fs.boost).toBe(true);
    expect(fs.throttleDelta).toBe(0);

    input.resetMobileInputs();
    const afterReset = input.pollFlightState(0.016);
    expect(afterReset.roll).toBe(0);
    expect(afterReset.pitch).toBe(0);
    expect(afterReset.boost).toBe(false);
    expect(afterReset.brake).toBe(false);
  });
});

describe('Mobile config & Mobile graphics preset auto-selection', () => {
  it('defaults to Mode B (tap-buttons), smooth ramp, haptics on, auto-throttle on, and persists prefs', () => {
    const store = new Map<string, string>();
    const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
      },
    });

    try {
      expect(loadMobilePrefs()).toEqual(DEFAULT_MOBILE_PREFS);
      expect(DEFAULT_MOBILE_PREFS.controlMode).toBe('tap-buttons');
      expect(DEFAULT_MOBILE_PREFS.autoThrottle).toBe(true);

      saveMobilePrefs({
        uiMode: 'mobile',
        controlMode: 'touch-follow',
        rampCurve: 'snappy',
        hapticsEnabled: false,
        autoThrottle: true,
      });
      expect(loadMobilePrefs()).toEqual({
        uiMode: 'mobile',
        controlMode: 'touch-follow',
        rampCurve: 'snappy',
        hapticsEnabled: false,
        autoThrottle: true,
      });
      expect(resolveEffectiveUiMode('mobile')).toBe('mobile');
      expect(resolveEffectiveUiMode('desktop')).toBe('desktop');
    } finally {
      if (prevDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it('detects compact landscape phone viewports (844x390) as mobile', () => {
    const origW = window.innerWidth;
    const origH = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { value: 844, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 390, configurable: true });
    expect(detectMobileEnvironment()).toBe(true);

    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
    expect(detectMobileEnvironment()).toBe(false);

    Object.defineProperty(window, 'innerWidth', { value: origW, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: origH, configurable: true });
  });

  it('auto-selects mobile preset (DPR <= 1.5, SSAO/planar/godRays off) on mobile/Adreno HDR GPUs', () => {
    const mobilePreset = GRAPHICS_PRESETS.mobile;
    expect(mobilePreset.maxDpr).toBeLessThanOrEqual(1.5);
    expect(mobilePreset.ssao).toBe(false);
    expect(mobilePreset.planarReflections).toBe(false);
    expect(mobilePreset.godRays).toBe(false);

    expect(selectInitialPreset(makeMockCaps({ isMobileViewport: true }))).toBe('mobile');
    expect(selectInitialPreset(makeMockCaps({ rendererString: 'Adreno (TM) 740' }))).toBe('mobile');
    expect(selectInitialPreset(makeMockCaps({ rendererString: 'Mali-G715' }))).toBe('mobile');
    expect(selectInitialPreset(makeMockCaps({ isMobileViewport: true, extColorBufferHalfFloat: false }))).toBe('low');
    expect(selectInitialPreset(makeMockCaps({ rendererString: 'Google SwiftShader' }))).toBe('low');
    expect(selectInitialPreset(makeMockCaps({ isMobileViewport: false, recommendedPreset: 'high' }))).toBe('high');
  });
});
