import { useCallback, useEffect, useRef, useState } from 'react';
import {
  loadMobilePrefs,
  resolveEffectiveUiMode,
  saveMobilePrefs,
  type EffectiveUiMode,
  type MobilePrefs,
} from './config/mobileConfig';
import { GameEngine } from './core/GameEngine';
import { hideSystemBars, registerNativeLifecycle } from './core/nativeBridge';
import type { TelemetrySnapshot } from './core/TelemetryBridge';
import type { CursorReticleDomHandles } from './ui/CursorReticle';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { HudOverlay } from './ui/HudOverlay';
import { LoadingOverlay } from './ui/LoadingOverlay';

function GameShell() {
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [snap, setSnap] = useState<TelemetrySnapshot | null>(null);
  const [loading, setLoading] = useState({ progress: 0, label: 'Booting renderer', done: false });
  const [gfxOpen, setGfxOpen] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [mobilePrefs, setMobilePrefs] = useState<MobilePrefs>(() => loadMobilePrefs());
  const [effectiveUiMode, setEffectiveUiMode] = useState<EffectiveUiMode>(() =>
    resolveEffectiveUiMode(loadMobilePrefs().uiMode),
  );

  const gfxOpenRef = useRef(gfxOpen);
  gfxOpenRef.current = gfxOpen;
  const effectiveModeRef = useRef(effectiveUiMode);
  effectiveModeRef.current = effectiveUiMode;

  useEffect(() => {
    setEffectiveUiMode(resolveEffectiveUiMode(mobilePrefs.uiMode));
    saveMobilePrefs(mobilePrefs);
  }, [mobilePrefs]);

  useEffect(() => {
    if (mobilePrefs.uiMode !== 'auto') return;
    const syncAuto = () => {
      setEffectiveUiMode(resolveEffectiveUiMode('auto'));
    };
    window.addEventListener('resize', syncAuto);
    let mq: MediaQueryList | null = null;
    if (typeof window.matchMedia === 'function') {
      mq = window.matchMedia('(pointer: coarse)');
      if (mq && typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', syncAuto);
      }
    }
    return () => {
      window.removeEventListener('resize', syncAuto);
      if (mq && typeof mq.removeEventListener === 'function') {
        mq.removeEventListener('change', syncAuto);
      }
    };
  }, [mobilePrefs.uiMode]);

  useEffect(() => {
    engineRef.current?.configureMobileOptions({
      mobileUiActive: effectiveUiMode === 'mobile',
      rampCurve: mobilePrefs.rampCurve,
      hapticsEnabled: mobilePrefs.hapticsEnabled,
      autoThrottle: mobilePrefs.autoThrottle,
    });
  }, [effectiveUiMode, mobilePrefs.rampCurve, mobilePrefs.hapticsEnabled, mobilePrefs.autoThrottle, loading.done]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    void hideSystemBars();

    const engine = new GameEngine(host, {
      onLoadingProgress: (progress, label, done) => {
        setLoading({ progress, label, done });
      },
      onContextLost: (lost) => {
        setContextLost(lost);
      },
    });
    engineRef.current = engine;

    const unsub = engine.telemetry.subscribe((next) => {
      setSnap(next);
    });

    const unregisterLifecycle = registerNativeLifecycle({
      onBackButton: () => {
        const eng = engineRef.current;
        if (!eng) return;
        if (effectiveModeRef.current === 'mobile') {
          if (gfxOpenRef.current) {
            setGfxOpen(false);
            eng.setPaused(false);
          } else {
            eng.setPaused(true);
            setGfxOpen(true);
          }
        } else if (gfxOpenRef.current) {
          setGfxOpen(false);
        } else {
          eng.togglePause();
        }
      },
      onAppStateChange: (isActive) => {
        const eng = engineRef.current;
        if (!eng) return;
        eng.setAppActive(isActive);
        if (!isActive && effectiveModeRef.current === 'mobile') {
          setGfxOpen(true);
        }
      },
    });

    engine.init().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Failed to initialize WebGL2 context.';
      setBootError(msg);
    });

    return () => {
      unregisterLifecycle();
      unsub();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleRegisterReticle = useCallback((handles: CursorReticleDomHandles | null) => {
    engineRef.current?.setCursorReticleHandles(handles);
  }, []);

  const handleUpdateMobilePrefs = useCallback((patch: Partial<MobilePrefs>) => {
    setMobilePrefs((prev) => {
      const next = { ...prev, ...patch };
      if (patch.controlMode && patch.controlMode !== prev.controlMode) {
        engineRef.current?.resetMobileInputs();
      }
      if (patch.uiMode === 'desktop') {
        setGfxOpen(false);
      }
      return next;
    });
  }, []);

  const handleOpenMobileSettings = useCallback(() => {
    engineRef.current?.setPaused(true);
    setGfxOpen(true);
  }, []);

  const handleResumeMobile = useCallback(() => {
    setGfxOpen(false);
    engineRef.current?.setPaused(false);
  }, []);

  if (bootError) {
    return (
      <div className="fallback-screen" role="alert">
        <div className="fallback-card">
          <div className="fallback-tag">INITIALIZATION ERROR</div>
          <h1>Cannot Start AERO//DRIFT</h1>
          <p>{bootError}</p>
          <button type="button" className="hud-btn-primary" onClick={() => window.location.reload()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div ref={hostRef} className="game-canvas-host" />

      <LoadingOverlay
        progress={loading.progress}
        label={loading.label}
        visible={!loading.done}
      />

      {contextLost && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-kicker">WEBGL CONTEXT LOST</div>
            <h2>RECOVERING GPU</h2>
            <p className="controls-hint">Waiting for graphics driver restoration.</p>
          </div>
        </div>
      )}

      {loading.done && snap && (
        <HudOverlay
          snap={snap}
          effectiveUiMode={effectiveUiMode}
          mobilePrefs={mobilePrefs}
          mobileSteering={engineRef.current?.input.mobileSteering ?? null}
          gfxOpen={gfxOpen}
          onToggleGfx={() => setGfxOpen((o) => !o)}
          onOpenMobileSettings={handleOpenMobileSettings}
          onResumeMobile={handleResumeMobile}
          onUpdateMobilePrefs={handleUpdateMobilePrefs}
          onSelectPreset={(p) => engineRef.current?.setPreset(p)}
          onToggleFeature={(k) => engineRef.current?.toggleFeature(k)}
          onSelectScenario={(s) => engineRef.current?.setScenario(s)}
          onToggleSwarmArm={() => engineRef.current?.toggleSwarmArm()}
          onFireSwarm={() => engineRef.current?.fireSwarm()}
          onTogglePause={() => engineRef.current?.togglePause()}
          onRestart={() => engineRef.current?.restartRace()}
          onToggleFreeRoam={() => engineRef.current?.toggleFreeRoam()}
          onToggleAudio={() => engineRef.current?.toggleAudio()}
          onToggleCursor={() => engineRef.current?.toggleCursorFlight()}
          onToggleInvertY={() => engineRef.current?.toggleInvertY()}
          onRegisterReticle={handleRegisterReticle}
          onBoostTapHaptic={() => engineRef.current?.triggerUiHaptic('boost')}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <GameShell />
    </ErrorBoundary>
  );
}
