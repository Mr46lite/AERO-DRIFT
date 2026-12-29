import { useState } from 'react';
import type { GraphicsPresetId, GraphicsSettings } from '../config/graphicsPresets';
import type {
  MobileControlMode,
  MobilePrefs,
  SteeringRampCurve,
  UiModePreference,
} from '../config/mobileConfig';
import type { TargetScenarioId } from '../gameplay/AIJetController';

interface MobileSettingsDrawerProps {
  open: boolean;
  prefs: MobilePrefs;
  settings: GraphicsSettings;
  scenario: TargetScenarioId;
  freeRoam: boolean;
  audioMuted: boolean;
  invertY: boolean;
  stats: {
    fps: number;
    frameMs: number;
    drawCalls: number;
    triangles: number;
    gpuLabel: string;
    bloomMode: 'HDR' | 'LDR-Safe';
  };
  onResume: () => void;
  onRestart: () => void;
  onUpdatePrefs: (patch: Partial<MobilePrefs>) => void;
  onSelectPreset: (preset: Exclude<GraphicsPresetId, 'custom'>) => void;
  onSelectScenario: (s: TargetScenarioId) => void;
  onToggleFreeRoam: () => void;
  onToggleAudio: () => void;
  onToggleInvertY: () => void;
}

const PRESETS: Array<Exclude<GraphicsPresetId, 'custom'>> = ['mobile', 'low', 'medium', 'high', 'ultra'];
const SCENARIOS: Array<[TargetScenarioId, string]> = [
  ['race', 'Live Race'],
  ['none', '0 Ahead'],
  ['solo', '1 Ahead'],
  ['pair', '2 Ahead'],
];
const RAMP_CURVES: Array<[SteeringRampCurve, string]> = [
  ['smooth', 'Smooth'],
  ['linear', 'Linear'],
  ['snappy', 'Snappy'],
];

export function MobileSettingsDrawer({
  open,
  prefs,
  settings,
  scenario,
  freeRoam,
  audioMuted,
  invertY,
  stats,
  onResume,
  onRestart,
  onUpdatePrefs,
  onSelectPreset,
  onSelectScenario,
  onToggleFreeRoam,
  onToggleAudio,
  onToggleInvertY,
}: MobileSettingsDrawerProps) {
  const [diagOpen, setDiagOpen] = useState(false);

  if (!open) return null;

  const setUiMode = (mode: UiModePreference) => onUpdatePrefs({ uiMode: mode });
  const setControlMode = (mode: MobileControlMode) => onUpdatePrefs({ controlMode: mode });
  const setRampCurve = (curve: SteeringRampCurve) => onUpdatePrefs({ rampCurve: curve });

  return (
    <div
      className="mobile-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Flight paused and settings"
      data-testid="mobile-settings-drawer"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="mobile-drawer-card">
        <div className="mobile-drawer-header">
          <div>
            <div className="modal-kicker">FLIGHT PAUSED</div>
            <h2 className="mobile-drawer-title">AERO//DRIFT</h2>
          </div>
          <div className="mobile-drawer-top-actions">
            <button type="button" className="hud-btn-primary mobile-drawer-btn" onClick={onResume} data-testid="mobile-resume-btn">
              Resume
            </button>
            <button type="button" className="hud-btn-secondary mobile-drawer-btn" onClick={onRestart} data-testid="mobile-restart-btn">
              Restart
            </button>
          </div>
        </div>

        <div className="mobile-drawer-grid">
          <section className="gfx-section">
            <div className="gfx-heading"><span>UI MODE</span></div>
            <div className="mobile-seg-row">
              <button
                type="button"
                className="gfx-chip is-active"
                onClick={() => setUiMode('mobile')}
                data-testid="ui-mode-mobile"
              >
                Mobile Tap-Play
              </button>
              <button
                type="button"
                className="gfx-chip"
                onClick={() => setUiMode('desktop')}
                data-testid="ui-mode-desktop"
              >
                Desktop
              </button>
            </div>
          </section>

          <section className="gfx-section">
            <div className="gfx-heading"><span>CONTROL MODE</span></div>
            <div className="mobile-seg-row">
              <button
                type="button"
                className={`gfx-chip ${prefs.controlMode === 'tap-buttons' ? 'is-active' : ''}`}
                onClick={() => setControlMode('tap-buttons')}
                data-testid="control-mode-tap-buttons"
              >
                4-Button Tap-Play
              </button>
              <button
                type="button"
                className={`gfx-chip ${prefs.controlMode === 'touch-follow' ? 'is-active' : ''}`}
                onClick={() => setControlMode('touch-follow')}
                data-testid="control-mode-touch-follow"
              >
                Touch-Follow
              </button>
            </div>
          </section>

          {prefs.controlMode === 'tap-buttons' && (
            <section className="gfx-section">
              <div className="gfx-heading"><span>STEERING RAMP</span></div>
              <div className="mobile-seg-row mobile-seg-3">
                {RAMP_CURVES.map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`gfx-chip ${prefs.rampCurve === id ? 'is-active' : ''}`}
                    onClick={() => setRampCurve(id)}
                    data-testid={`ramp-curve-${id}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="gfx-section">
            <div className="gfx-heading">
              <span>GRAPHICS PRESET</span>
              <span className="gfx-badge">{settings.preset.toUpperCase()}</span>
            </div>
            <div className="mobile-preset-grid">
              {PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`gfx-chip ${settings.preset === p ? 'is-active' : ''}`}
                  onClick={() => onSelectPreset(p)}
                  data-testid={`preset-${p}`}
                >
                  {p.toUpperCase()}
                </button>
              ))}
            </div>
          </section>

          <section className="gfx-section">
            <div className="gfx-heading"><span>TARGET SCENARIO</span></div>
            <div className="gfx-preset-grid">
              {SCENARIOS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`gfx-chip ${scenario === id ? 'is-active' : ''}`}
                  onClick={() => onSelectScenario(id)}
                  data-testid={`scenario-${id}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>

          <section className="gfx-section">
            <div className="gfx-heading"><span>FLIGHT & PREFERENCES</span></div>
            <button
              type="button"
              className={`gfx-wide-btn ${freeRoam ? 'is-active' : ''}`}
              onClick={onToggleFreeRoam}
              data-testid="mobile-freeroam-toggle"
            >
              {freeRoam ? 'FREE ROAM (SWITCH TO RACE)' : '3-LAP RACE (SWITCH TO FREE ROAM)'}
            </button>
            <div className="gfx-toggles" style={{ marginTop: 6 }}>
              <label className="gfx-toggle-row">
                <span>Audio (SFX)</span>
                <input type="checkbox" checked={!audioMuted} onChange={onToggleAudio} data-testid="mobile-toggle-audio" />
              </label>
              <label className="gfx-toggle-row">
                <span>Invert Y Axis</span>
                <input type="checkbox" checked={invertY} onChange={onToggleInvertY} data-testid="mobile-toggle-invert-y" />
              </label>
              <label className="gfx-toggle-row">
                <span>Haptic Feedback</span>
                <input
                  type="checkbox"
                  checked={prefs.hapticsEnabled}
                  onChange={() => onUpdatePrefs({ hapticsEnabled: !prefs.hapticsEnabled })}
                  data-testid="mobile-toggle-haptics"
                />
              </label>
              <label className="gfx-toggle-row">
                <span>Auto-Throttle</span>
                <input
                  type="checkbox"
                  checked={prefs.autoThrottle}
                  onChange={() => onUpdatePrefs({ autoThrottle: !prefs.autoThrottle })}
                  data-testid="mobile-toggle-autothrottle"
                />
              </label>
            </div>
          </section>
        </div>

        <button
          type="button"
          className="mobile-diag-toggle"
          onClick={() => setDiagOpen((d) => !d)}
        >
          {diagOpen ? 'Hide Diagnostics' : 'Show Diagnostics'}
        </button>

        {diagOpen && (
          <div className="gfx-metrics" style={{ marginTop: 6 }}>
            <div><span>FPS</span><strong>{Math.round(stats.fps)}</strong></div>
            <div><span>Frame</span><strong>{stats.frameMs.toFixed(1)} ms</strong></div>
            <div><span>Draws</span><strong>{stats.drawCalls}</strong></div>
            <div><span>Tris</span><strong>{(stats.triangles / 1000).toFixed(1)}k</strong></div>
            <div><span>Bloom</span><strong>{stats.bloomMode}</strong></div>
            <div><span>Max DPR</span><strong>{settings.maxDpr}</strong></div>
            <div className="gfx-metric-wide"><span>GPU</span><strong>{stats.gpuLabel}</strong></div>
          </div>
        )}
      </div>
    </div>
  );
}
