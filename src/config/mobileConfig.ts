export type UiModePreference = 'auto' | 'mobile' | 'desktop';
export type EffectiveUiMode = 'mobile' | 'desktop';
export type MobileControlMode = 'tap-buttons' | 'touch-follow';
export type SteeringRampCurve = 'linear' | 'smooth' | 'snappy';

export interface MobilePrefs {
  uiMode: UiModePreference;
  controlMode: MobileControlMode;
  rampCurve: SteeringRampCurve;
  hapticsEnabled: boolean;
  autoThrottle: boolean;
}

export const MOBILE_PREFS_STORAGE_KEY = 'aero-drift-mobile-prefs-v1';

export const DEFAULT_MOBILE_PREFS: MobilePrefs = {
  uiMode: 'auto',
  controlMode: 'tap-buttons', // Mode B — 4-Button Landscape Tap-Play default
  rampCurve: 'smooth',
  hapticsEnabled: true,
  autoThrottle: true,
};

export const STEERING_RAMP_UP_SEC = 0.42;
export const STEERING_DECAY_RATE = 7.5;

export function isCapacitorNativeRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function') return false;
  try {
    return cap.isNativePlatform();
  } catch {
    return false;
  }
}

export function detectCompactLandscapeViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth <= 960 && window.innerHeight <= 520;
}

export function detectMobileEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if (isCapacitorNativeRuntime()) return true;
  if (window.innerWidth <= 768) return true;
  if (detectCompactLandscapeViewport()) return true;
  if (typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(pointer: coarse)').matches) return true;
    } catch {
      // Ignore matchMedia errors
    }
  }
  return false;
}

export function resolveEffectiveUiMode(pref: UiModePreference): EffectiveUiMode {
  if (pref === 'mobile' || pref === 'desktop') return pref;
  return detectMobileEnvironment() ? 'mobile' : 'desktop';
}

export function loadMobilePrefs(): MobilePrefs {
  try {
    const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined;
    if (!storage) return { ...DEFAULT_MOBILE_PREFS };
    const raw = storage.getItem(MOBILE_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MOBILE_PREFS };
    const parsed = JSON.parse(raw) as Partial<MobilePrefs>;
    const uiMode: UiModePreference =
      parsed.uiMode === 'mobile' || parsed.uiMode === 'desktop' || parsed.uiMode === 'auto'
        ? parsed.uiMode
        : DEFAULT_MOBILE_PREFS.uiMode;
    const controlMode: MobileControlMode =
      parsed.controlMode === 'tap-buttons' || parsed.controlMode === 'touch-follow'
        ? parsed.controlMode
        : DEFAULT_MOBILE_PREFS.controlMode;
    const rampCurve: SteeringRampCurve =
      parsed.rampCurve === 'linear' || parsed.rampCurve === 'smooth' || parsed.rampCurve === 'snappy'
        ? parsed.rampCurve
        : DEFAULT_MOBILE_PREFS.rampCurve;
    return {
      uiMode,
      controlMode,
      rampCurve,
      hapticsEnabled:
        typeof parsed.hapticsEnabled === 'boolean'
          ? parsed.hapticsEnabled
          : DEFAULT_MOBILE_PREFS.hapticsEnabled,
      autoThrottle:
        typeof parsed.autoThrottle === 'boolean'
          ? parsed.autoThrottle
          : DEFAULT_MOBILE_PREFS.autoThrottle,
    };
  } catch {
    return { ...DEFAULT_MOBILE_PREFS };
  }
}

export function saveMobilePrefs(prefs: MobilePrefs): void {
  try {
    const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined;
    if (!storage) return;
    storage.setItem(MOBILE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota/privacy errors
  }
}
