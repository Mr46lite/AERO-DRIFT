import type { TelemetrySnapshot } from '../core/TelemetryBridge';
import type { GraphicsPresetId } from '../config/graphicsPresets';
import type { EffectiveUiMode, MobilePrefs } from '../config/mobileConfig';
import type { MobileSteeringController } from '../core/mobileSteering';
import type { TargetScenarioId } from '../gameplay/AIJetController';
import { CursorReticle, type CursorReticleDomHandles } from './CursorReticle';
import { GraphicsPanel, type BooleanSettingKey } from './GraphicsPanel';
import { MobileSettingsDrawer } from './MobileSettingsDrawer';
import { MobileTapControls } from './MobileTapControls';
import { SwarmButton } from './SwarmButton';
import { TargetBrackets } from './TargetBrackets';
import { TouchFollowLayer } from './TouchFollowLayer';

function formatTime(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '--:--.--';
  const totalSec = ms / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const hundredths = Math.floor((ms % 1000) / 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

interface HudOverlayProps {
  snap: TelemetrySnapshot;
  effectiveUiMode: EffectiveUiMode;
  mobilePrefs: MobilePrefs;
  mobileSteering: MobileSteeringController | null;
  gfxOpen: boolean;
  onToggleGfx: () => void;
  onOpenMobileSettings: () => void;
  onResumeMobile: () => void;
  onUpdateMobilePrefs: (patch: Partial<MobilePrefs>) => void;
  onSelectPreset: (p: Exclude<GraphicsPresetId, 'custom'>) => void;
  onToggleFeature: (k: BooleanSettingKey) => void;
  onSelectScenario: (s: TargetScenarioId) => void;
  onToggleSwarmArm: () => void;
  onFireSwarm: () => void;
  onTogglePause: () => void;
  onRestart: () => void;
  onToggleFreeRoam: () => void;
  onToggleAudio: () => void;
  onToggleCursor: () => void;
  onToggleInvertY: () => void;
  onRegisterReticle: (handles: CursorReticleDomHandles | null) => void;
  onBoostTapHaptic: () => void;
}

export function HudOverlay({
  snap,
  effectiveUiMode,
  mobilePrefs,
  mobileSteering,
  gfxOpen,
  onToggleGfx,
  onOpenMobileSettings,
  onResumeMobile,
  onUpdateMobilePrefs,
  onSelectPreset,
  onToggleFeature,
  onSelectScenario,
  onToggleSwarmArm,
  onFireSwarm,
  onTogglePause,
  onRestart,
  onToggleFreeRoam,
  onToggleAudio,
  onToggleCursor,
  onToggleInvertY,
  onRegisterReticle,
  onBoostTapHaptic,
}: HudOverlayProps) {
  const showSpeedTape = snap.mach >= 0.96;

  if (effectiveUiMode === 'mobile') {
    const controlsActive = snap.phase === 'racing' || snap.phase === 'freeroam';
    const showSettingsDrawer = gfxOpen || snap.phase === 'paused';

    return (
      <div
        className={`hud-root mobile-hud-root ${snap.checkpointFlashTimer > 0 ? 'flash-cp' : ''} ${snap.hitFeedbackTimer > 0 ? 'flash-hit' : ''} ${snap.machPulse > 0.05 ? 'is-mach-pulse' : ''} ${snap.highGPulse > 0.2 ? 'is-high-g' : ''}`}
        data-testid="mobile-hud-root"
      >
        <TargetBrackets
          targets={snap.targets}
          swarmArmed={snap.swarmArmed}
          multiBlocked={snap.swarmState === 'BLOCKED_MULTI'}
        />

        {/* Minimal artificial horizon pip */}
        <div className="horizon-frame mobile-horizon" aria-hidden="true">
          <div
            className="horizon-roll"
            style={{
              transform: `rotate(${(-snap.rollDeg).toFixed(1)}deg) translateY(${Math.max(-28, Math.min(28, snap.pitchDeg * 0.7)).toFixed(1)}px)`,
            }}
          >
            <span className="horizon-line left" />
            <span className="horizon-line right" />
          </div>
          <span className="horizon-center-pip" />
        </div>

        {/* Mode A Touch-Follow full-screen drag layer (sits behind buttons & HUD) */}
        {mobilePrefs.controlMode === 'touch-follow' && mobileSteering && (
          <TouchFollowLayer
            steering={mobileSteering}
            enabled={controlsActive && !showSettingsDrawer}
            swarmState={snap.swarmState}
            swarmCanShowButton={snap.swarmCanShowButton}
            swarmArmed={snap.swarmArmed}
            swarmCanFire={snap.swarmCanFire}
            swarmCandidateCount={snap.swarmCandidateCount}
            swarmCooldown={snap.swarmCooldown}
            onToggleSwarmArm={onToggleSwarmArm}
            onFireSwarm={onFireSwarm}
            onBoostTapHaptic={onBoostTapHaptic}
          />
        )}

        {/* Minimal Landscape Top HUD: Speed, Altitude, Lap/Checkpoint, Pause */}
        <header className="mobile-hud-top">
          <div className="mobile-stat-pair">
            <div className="mobile-stat">
              <span className="tape-lbl">SPD</span>
              <strong data-testid="hud-speed">{Math.round(snap.knots)}</strong>
              <small className={showSpeedTape ? 'is-mach' : ''}>M {snap.mach.toFixed(2)}</small>
            </div>
            <div className="mobile-stat">
              <span className="tape-lbl">ALT</span>
              <strong data-testid="hud-alt">{Math.round(snap.altitudeM)}</strong>
              <small>M</small>
            </div>
          </div>

          <div className="mobile-race-pill">
            {snap.phase === 'freeroam' ? (
              <div className="mobile-race-line">
                <span>FREE</span>
                <span className="mobile-race-sep">·</span>
                <span>G{snap.nextCheckpoint + 1}/{snap.totalCheckpoints}</span>
                <span className="mobile-race-sep">·</span>
                <span>{Math.round(snap.checkpointDistM)}m</span>
              </div>
            ) : (
              <div className="mobile-race-line">
                <span>L{snap.lap}/{snap.totalLaps}</span>
                <span className="mobile-race-sep">·</span>
                <span>G{snap.nextCheckpoint + 1}/{snap.totalCheckpoints}</span>
                <span className="mobile-race-sep">·</span>
                <span>{Math.round(snap.checkpointDistM)}m</span>
              </div>
            )}
            <div className="bearing-bar" aria-hidden="true">
              <span
                className="bearing-pip"
                style={{
                  left: `${Math.max(4, Math.min(96, 50 + (snap.checkpointBearingDeg / 90) * 44)).toFixed(1)}%`,
                }}
              />
            </div>
          </div>

          <button
            type="button"
            className="mobile-pause-btn"
            onClick={onOpenMobileSettings}
            aria-label="Pause and open settings"
            data-testid="mobile-pause-btn"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" />
              <rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" />
            </svg>
          </button>
        </header>

        {snap.wrongWay && snap.phase === 'racing' && (
          <div className="wrong-way-banner mobile-wrong-way" role="status" aria-live="polite" data-testid="wrong-way-banner">
            WRONG WAY
          </div>
        )}

        {snap.phase === 'countdown' && (
          <div className="center-banner countdown-banner" aria-live="assertive">
            <div className="banner-kicker">CANYON CIRCUIT</div>
            <div className="banner-num">{Math.max(1, Math.ceil(snap.countdown))}</div>
          </div>
        )}

        {snap.phase === 'finished' && (
          <div className="modal-backdrop">
            <div className="modal-card mobile-finish-card">
              <div className="modal-kicker">CIRCUIT COMPLETE</div>
              <h2>{formatTime(snap.raceElapsedMs)}</h2>
              <div className="finish-stats">
                <div><span>Best Lap</span><strong>{formatTime(snap.bestLapMs)}</strong></div>
                <div><span>Best Race</span><strong>{formatTime(snap.bestRaceMs)}</strong></div>
                <div><span>Hits</span><strong>{snap.hitsScored}</strong></div>
              </div>
              <div className="modal-actions">
                <button type="button" className="hud-btn-primary" onClick={onRestart}>
                  Race Again
                </button>
                <button type="button" className="hud-btn-secondary" onClick={onToggleFreeRoam}>
                  Free Roam
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Compact centered boost meter tucked cleanly between thumb clusters */}
        <div className="mobile-boost-meter" aria-label={`Boost ${Math.round(snap.boostEnergy * 100)} percent`}>
          <span className="mobile-boost-label">{snap.boosting ? 'AFTERBURNER' : 'BOOST'}</span>
          <div className="bar-track mobile-boost-track">
            <div
              className={`bar-fill bar-bst ${snap.boosting ? 'is-boosting' : ''}`}
              style={{ width: `${Math.round(snap.boostEnergy * 100)}%` }}
            />
          </div>
        </div>

        {/* Mode B: 4-Button Landscape Tap-Play (legacy TouchControls completely unmounted) */}
        {mobilePrefs.controlMode === 'tap-buttons' && mobileSteering && (
          <MobileTapControls
            steering={mobileSteering}
            enabled={controlsActive && !showSettingsDrawer}
            invertY={snap.invertY}
            swarmState={snap.swarmState}
            swarmCanShowButton={snap.swarmCanShowButton}
            swarmArmed={snap.swarmArmed}
            swarmCanFire={snap.swarmCanFire}
            swarmCandidateCount={snap.swarmCandidateCount}
            swarmCooldown={snap.swarmCooldown}
            onToggleSwarmArm={onToggleSwarmArm}
            onFireSwarm={onFireSwarm}
            onBoostTapHaptic={onBoostTapHaptic}
          />
        )}

        {/* Portrait-browser gentle rotation hint (Android app itself is sensorLandscape-locked) */}
        <div className="mobile-rotate-hint" aria-live="polite">
          <span>Rotate to landscape for Tap-Play</span>
        </div>

        <MobileSettingsDrawer
          open={showSettingsDrawer}
          prefs={mobilePrefs}
          settings={snap.settings}
          scenario={snap.scenario}
          freeRoam={snap.phase === 'freeroam'}
          audioMuted={snap.audioMuted}
          invertY={snap.invertY}
          stats={{
            fps: snap.fps,
            frameMs: snap.frameMs,
            drawCalls: snap.drawCalls,
            triangles: snap.triangles,
            gpuLabel: snap.gpuLabel,
            bloomMode: snap.bloomMode,
          }}
          onResume={onResumeMobile}
          onRestart={() => {
            onResumeMobile();
            onRestart();
          }}
          onUpdatePrefs={onUpdateMobilePrefs}
          onSelectPreset={onSelectPreset}
          onSelectScenario={onSelectScenario}
          onToggleFreeRoam={onToggleFreeRoam}
          onToggleAudio={onToggleAudio}
          onToggleInvertY={onToggleInvertY}
        />
      </div>
    );
  }

  // Desktop UI (100% preserved)
  return (
    <div
      className={`hud-root ${snap.checkpointFlashTimer > 0 ? 'flash-cp' : ''} ${snap.hitFeedbackTimer > 0 ? 'flash-hit' : ''} ${snap.machPulse > 0.05 ? 'is-mach-pulse' : ''} ${snap.highGPulse > 0.2 ? 'is-high-g' : ''}`}
      data-testid="desktop-hud-root"
    >
      <TargetBrackets
        targets={snap.targets}
        swarmArmed={snap.swarmArmed}
        multiBlocked={snap.swarmState === 'BLOCKED_MULTI'}
      />

      <CursorReticle onRegisterHandles={onRegisterReticle} />

      {/* Artificial horizon pitch/roll indicator */}
      <div className="horizon-frame" aria-hidden="true">
        <div
          className="horizon-roll"
          style={{
            transform: `rotate(${(-snap.rollDeg).toFixed(1)}deg) translateY(${Math.max(-36, Math.min(36, snap.pitchDeg * 0.9)).toFixed(1)}px)`,
          }}
        >
          <span className="horizon-line left" />
          <span className="horizon-line right" />
        </div>
        <span className="horizon-center-pip" />
      </div>

      {/* Top Row: Left telemetry / Center race compass / Right GFX drawer */}
      <header className="hud-top-bar">
        <div className="hud-tape-left">
          <div className="tape-stat">
            <span className="tape-lbl">SPD</span>
            <strong data-testid="hud-speed">{Math.round(snap.knots)}</strong>
            <small className={showSpeedTape ? 'is-mach' : ''}>M {snap.mach.toFixed(2)}</small>
          </div>
          <div className="tape-stat">
            <span className="tape-lbl">ALT</span>
            <strong data-testid="hud-alt">{Math.round(snap.altitudeM)}</strong>
            <small>M</small>
          </div>
          <div className="tape-stat desktop-only">
            <span className="tape-lbl">HDG</span>
            <strong>{String(Math.round(snap.headingDeg)).padStart(3, '0')}</strong>
            <small>{snap.gLoad.toFixed(1)}G</small>
          </div>
        </div>

        <div className="hud-race-center">
          {snap.phase === 'freeroam' ? (
            <>
              <div className="race-badge">FREE ROAM</div>
              <div className="race-sub">GATE {snap.nextCheckpoint + 1}/{snap.totalCheckpoints} · {Math.round(snap.checkpointDistM)}m</div>
            </>
          ) : (
            <>
              <div className="race-badge">
                LAP {snap.lap}/{snap.totalLaps} · {formatTime(snap.lapElapsedMs)}
              </div>
              <div className="race-sub">
                GATE {snap.nextCheckpoint + 1}/{snap.totalCheckpoints} · {Math.round(snap.checkpointDistM)}m
                {snap.bestLapMs !== null ? ` · BEST ${formatTime(snap.bestLapMs)}` : ''}
              </div>
            </>
          )}
          <div className="bearing-bar" aria-hidden="true">
            <span
              className="bearing-pip"
              style={{
                left: `${Math.max(4, Math.min(96, 50 + (snap.checkpointBearingDeg / 90) * 44)).toFixed(1)}%`,
              }}
            />
          </div>
        </div>

        <GraphicsPanel
          open={gfxOpen}
          onToggleOpen={onToggleGfx}
          settings={snap.settings}
          onSelectPreset={onSelectPreset}
          onToggleFeature={onToggleFeature}
          scenario={snap.scenario}
          onSelectScenario={onSelectScenario}
          freeRoam={snap.phase === 'freeroam'}
          onToggleFreeRoam={onToggleFreeRoam}
          audioMuted={snap.audioMuted}
          onToggleAudio={onToggleAudio}
          isDesktopPointer={snap.isDesktopPointer}
          cursorEnabled={snap.cursorEnabled}
          invertY={snap.invertY}
          onToggleCursor={onToggleCursor}
          onToggleInvertY={onToggleInvertY}
          onSwitchToMobileUi={() => onUpdateMobilePrefs({ uiMode: 'mobile' })}
          stats={{
            fps: snap.fps,
            frameMs: snap.frameMs,
            drawCalls: snap.drawCalls,
            triangles: snap.triangles,
            activeParticles: snap.activeParticles,
            culledFrustum: snap.culledFrustum,
            culledOccluded: snap.culledOccluded,
            gpuLabel: snap.gpuLabel,
            heightFormatLabel: snap.heightFormatLabel,
            bloomMode: snap.bloomMode,
          }}
        />
      </header>

      {snap.wrongWay && snap.phase === 'racing' && (
        <div className="wrong-way-banner" role="status" aria-live="polite" data-testid="wrong-way-banner">
          WRONG WAY · PRESS BACKSPACE TO RESET
        </div>
      )}

      {/* Center Banners: Countdown / Pause / Finish */}
      {snap.phase === 'countdown' && (
        <div className="center-banner countdown-banner" aria-live="assertive">
          <div className="banner-kicker">CANYON CIRCUIT</div>
          <div className="banner-num">{Math.max(1, Math.ceil(snap.countdown))}</div>
        </div>
      )}

      {snap.phase === 'paused' && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-kicker">FLIGHT PAUSED</div>
            <h2>HOLDING PATTERN</h2>
            <p className="controls-hint">
              Mouse Steer (V Toggle) · LMB Swarm · RMB Boost · Wheel Throttle · W/S Pitch · A/D Roll · E/Z Yaw · Shift Boost · C Brake · Q Arm · F/Space Fire · Backspace Reset · R Restart
            </p>
            <div className="modal-actions">
              <button type="button" className="hud-btn-primary" onClick={onTogglePause}>
                Resume (Esc)
              </button>
              <button type="button" className="hud-btn-secondary" onClick={onRestart}>
                Restart Race (R)
              </button>
            </div>
          </div>
        </div>
      )}

      {snap.phase === 'finished' && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-kicker">CIRCUIT COMPLETE</div>
            <h2>{formatTime(snap.raceElapsedMs)}</h2>
            <div className="finish-stats">
              <div><span>Best Lap</span><strong>{formatTime(snap.bestLapMs)}</strong></div>
              <div><span>Best Race</span><strong>{formatTime(snap.bestRaceMs)}</strong></div>
              <div><span>Hits Scored</span><strong>{snap.hitsScored}</strong></div>
            </div>
            <div className="modal-actions">
              <button type="button" className="hud-btn-primary" onClick={onRestart}>
                Race Again (R)
              </button>
              <button type="button" className="hud-btn-secondary" onClick={onToggleFreeRoam}>
                Free Roam
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Bar: Swarm pop-up + Throttle/Boost + Compact hints */}
      <footer className="hud-bottom">
        <SwarmButton
          state={snap.swarmState}
          canShowButton={snap.swarmCanShowButton}
          armed={snap.swarmArmed}
          canFire={snap.swarmCanFire}
          candidateCount={snap.swarmCandidateCount}
          cooldown={snap.swarmCooldown}
          onToggleArm={onToggleSwarmArm}
          onFire={onFireSwarm}
        />

        <div className="thrust-bars">
          <div className="bar-item">
            <span>THR {Math.round(snap.throttle * 100)}%</span>
            <div className="bar-track">
              <div className="bar-fill bar-thr" style={{ width: `${Math.round(snap.throttle * 100)}%` }} />
            </div>
          </div>
          <div className="bar-item">
            <span>{snap.boosting ? 'AFTERBURNER' : 'BOOST'}</span>
            <div className="bar-track">
              <div
                className={`bar-fill bar-bst ${snap.boosting ? 'is-boosting' : ''}`}
                style={{ width: `${Math.round(snap.boostEnergy * 100)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="hud-key-hints desktop-only">
          <span>{snap.cursorEnabled ? 'Mouse Steer' : 'W/S Pitch'}</span>
          <span>{snap.cursorEnabled ? 'LMB Swarm' : 'A/D Bank'}</span>
          <span>{snap.cursorEnabled ? 'RMB Boost' : 'Shift Boost'}</span>
          <span>V Mouse</span>
          <span>Esc Pause</span>
          {snap.activeMissiles > 0 && <span className="hit-chip">MSL {snap.activeMissiles}</span>}
          {snap.hitsScored > 0 && <span className="hit-chip">HITS {snap.hitsScored}</span>}
        </div>
      </footer>
    </div>
  );
}
