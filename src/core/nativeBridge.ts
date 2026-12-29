import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar } from '@capacitor/status-bar';
import { KeepAwake } from '@capacitor-community/keep-awake';

export type HapticKind = 'boost' | 'swarm' | 'collision' | 'tap';

let keepAwakeActive = false;

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function triggerHaptic(kind: HapticKind, enabled: boolean): void {
  if (!enabled || !isNativePlatform()) return;
  let style: ImpactStyle = ImpactStyle.Light;
  if (kind === 'boost') style = ImpactStyle.Medium;
  else if (kind === 'swarm') style = ImpactStyle.Medium;
  else if (kind === 'collision') style = ImpactStyle.Heavy;
  try {
    const p = Haptics.impact({ style });
    if (p && typeof p.catch === 'function') void p.catch(() => undefined);
  } catch {
    // Ignore haptic plugin failures
  }
}

export async function setKeepAwake(awake: boolean): Promise<void> {
  if (!isNativePlatform() || keepAwakeActive === awake) return;
  keepAwakeActive = awake;
  try {
    if (awake) {
      await KeepAwake.keepAwake();
    } else {
      await KeepAwake.allowSleep();
    }
  } catch {
    keepAwakeActive = !awake;
  }
}

export async function hideSystemBars(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await StatusBar.hide();
  } catch {
    // Ignore StatusBar failures on unsupported platforms
  }
}

export interface NativeLifecycleHandlers {
  onBackButton: () => void;
  onAppStateChange: (isActive: boolean) => void;
}

export function registerNativeLifecycle(handlers: NativeLifecycleHandlers): () => void {
  if (!isNativePlatform()) return () => undefined;

  let disposed = false;
  const handles: Array<{ remove: () => Promise<void> }> = [];

  const trackHandle = (promise: Promise<{ remove: () => Promise<void> }>) => {
    promise
      .then((h) => {
        if (disposed) {
          void h.remove().catch(() => undefined);
        } else {
          handles.push(h);
        }
      })
      .catch(() => undefined);
  };

  try {
    trackHandle(
      CapApp.addListener('backButton', () => {
        handlers.onBackButton();
      }),
    );
    trackHandle(
      CapApp.addListener('appStateChange', (state) => {
        handlers.onAppStateChange(state.isActive);
      }),
    );
  } catch {
    // Ignore listener registration errors
  }

  return () => {
    disposed = true;
    for (const h of handles) {
      void h.remove().catch(() => undefined);
    }
    handles.length = 0;
  };
}
