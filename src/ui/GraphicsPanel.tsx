import type { GraphicsPresetId, GraphicsSettings } from '../config/graphicsPresets';
import type { TargetScenarioId } from '../gameplay/AIJetController';

interface GraphicsPanelProps {
  open: boolean;
  onToggleOpen: () => void;
  settings: GraphicsSettings;
  onSelectPreset: (preset: Exclude<GraphicsPresetId, 'custom'>) => void;
  onToggleFeature: (key: BooleanSettingKey) => void;
  scenario: TargetScenarioId;
  onSelectScenario: (s: TargetScenarioId) => void;
  freeRoam: boolean;
  onToggleFreeRoam: () => void;
  audioMuted: boolean;
  onToggleAudio: () => void;
  isDesktopPointer: boolean;
  cursorEnabled: boolean;
  invertY: boolean;
  onToggleCursor: () => void;
  onToggleInvertY: () => void;
  onSwitchToMobileUi: () => void;
  stats: {
    fps: number;
    frameMs: number;
    drawCalls: number;
    triangles: number;
    activeParticles: number;
    culledFrustum: number;
    culledOccluded: number;
    gpuLabel: string;
    heightFormatLabel: string;
    bloomMode: 'HDR' | 'LDR-Safe';
  };
}

export type BooleanSettingKey =
  | 'planarReflections'
  | 'shadows'
  | 'ssao'
  | 'godRays'
  | 'bloom'
  | 'motionBlur'
  | 'fxaa'
  | 'acesGrading'
  | 'sss'
  | 'interiorMapping'
  | 'vapourCone'
  | 'wingtipVortices'
  | 'shockDiamonds'
  | 'particles'
  | 'occlusionCulling';

const FEATURE_LABELS: Array<[BooleanSettingKey, string]> = [
  ['planarReflections', 'Planar Water Refl (y=0)'],
  ['shadows', 'Soft Shadows (PCF)'],
  ['ssao', 'SSAO (Half-Res)'],
  ['godRays', 'Crepuscular God Rays'],
  ['bloom', 'Emissive Bloom'],
  ['motionBlur', 'Speed Motion Blur'],
  ['fxaa', 'FXAA 3.11 Edge AA'],
  ['acesGrading', 'ACES Filmic Grading'],
  ['sss', 'Subsurface Scattering'],
  ['interiorMapping', 'Interior Mapping'],
  ['vapourCone', 'Mach Vapour Cone'],
  ['wingtipVortices', 'Wingtip Vortices'],
  ['shockDiamonds', 'Shock Diamonds'],
  ['particles', 'GPU Pooled Particles'],
  ['occlusionCulling', 'Horizon Occlusion Cull'],
];

const PRESETS: Array<Exclude<GraphicsPresetId, 'custom'>> = ['mobile', 'low', 'medium', 'high', 'ultra'];
const SCENARIOS: Array<[TargetScenarioId, string]> = [
  ['race', 'Live Race'],
  ['none', '0 Ahead'],
  ['solo', '1 Ahead'],
  ['pair', '2 Ahead'],
];

export function GraphicsPanel({
  open,
  onToggleOpen,
  settings,
  onSelectPreset,
  onToggleFeature,
  scenario,
  onSelectScenario,
  freeRoam,
  onToggleFreeRoam,
  audioMuted,
  onToggleAudio,
  isDesktopPointer,
  cursorEnabled,
  invertY,
  onToggleCursor,
  onToggleInvertY,
  onSwitchToMobileUi,
  stats,
}: GraphicsPanelProps) {
  return (
    <div className="gfx-anchor">
      <div className="top-right-pills">
        {isDesktopPointer && (
          <button
            type="button"
            className={`hud-pill hud-pill-btn desktop-only ${cursorEnabled ? 'is-pill-active' : ''}`}
            onClick={onToggleCursor}
            aria-pressed={cursorEnabled}
            title="Toggle Desktop Cursor Flight (V)"
            data-testid="mouse-flight-toggle"
          >
            {cursorEnabled ? 'MOUSE: ON' : 'MOUSE: OFF'}
          </button>
        )}
        <button
          type="button"
          className="hud-pill hud-pill-btn"
          onClick={onToggleAudio}
          aria-label={audioMuted ? 'Unmute audio' : 'Mute audio'}
          title="Audio (M)"
        >
          {audioMuted ? 'SFX OFF' : 'SFX ON'}
        </button>
        <div className="hud-pill fps-pill" data-testid="fps-readout">
          <strong>{Math.round(stats.fps)}</strong> FPS
        </div>
        <button
          type="button"
          className="hud-pill hud-pill-btn"
          onClick={onToggleOpen}
          aria-expanded={open}
          data-testid="graphics-panel-toggle"
        >
          {open ? 'CLOSE' : 'GFX / LAB'}
        </button>
      </div>

      {open && (
        <aside className="gfx-drawer" aria-label="Graphics settings and test scenarios">
          <div className="gfx-section">
            <div className="gfx-heading">
              <span>GRAPHICS PRESET</span>
              <span className="gfx-badge">{settings.preset.toUpperCase()}</span>
            </div>
            <div className="gfx-preset-grid gfx-preset-grid-5">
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
          </div>

          <div className="gfx-section">
            <div className="gfx-heading">
              <span>TARGET SCENARIO (SWARM TEST)</span>
            </div>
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
          </div>

          <div className="gfx-section">
            <div className="gfx-heading">
              <span>FLIGHT MODE</span>
            </div>
            <button
              type="button"
              className={`gfx-wide-btn ${freeRoam ? 'is-active' : ''}`}
              onClick={onToggleFreeRoam}
            >
              {freeRoam ? 'MODE: FREE ROAM (SWITCH TO RACE)' : 'MODE: 3-LAP RACE (SWITCH TO FREE ROAM)'}
            </button>
            {isDesktopPointer && (
              <div className="gfx-toggles" style={{ marginTop: 6 }}>
                <label className="gfx-toggle-row">
                  <span>Cursor Flight (V)</span>
                  <input
                    type="checkbox"
                    checked={cursorEnabled}
                    onChange={onToggleCursor}
                    data-testid="toggle-cursor-flight"
                  />
                </label>
                <label className="gfx-toggle-row">
                  <span>Invert Y (Cursor)</span>
                  <input
                    type="checkbox"
                    checked={invertY}
                    onChange={onToggleInvertY}
                    data-testid="toggle-invert-y"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="gfx-section">
            <div className="gfx-heading">
              <span>UI MODE</span>
            </div>
            <div className="mobile-seg-row">
              <button
                type="button"
                className="gfx-chip is-active"
                aria-pressed="true"
                data-testid="ui-mode-desktop"
              >
                Desktop
              </button>
              <button
                type="button"
                className="gfx-chip"
                onClick={onSwitchToMobileUi}
                data-testid="ui-mode-mobile"
              >
                Mobile Tap-Play
              </button>
            </div>
          </div>

          <div className="gfx-section">
            <div className="gfx-heading">
              <span>PIPELINE TOGGLES</span>
            </div>
            <div className="gfx-toggles">
              {FEATURE_LABELS.map(([key, label]) => (
                <label key={key} className="gfx-toggle-row">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={settings[key]}
                    onChange={() => onToggleFeature(key)}
                    data-testid={`toggle-${key}`}
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="gfx-metrics">
            <div><span>Frame</span><strong>{stats.frameMs.toFixed(1)} ms</strong></div>
            <div><span>Draws</span><strong>{stats.drawCalls}</strong></div>
            <div><span>Tris</span><strong>{(stats.triangles / 1000).toFixed(1)}k</strong></div>
            <div><span>Particles</span><strong>{stats.activeParticles}</strong></div>
            <div><span>Frust Cull</span><strong>{stats.culledFrustum}</strong></div>
            <div><span>Occl Cull</span><strong>{stats.culledOccluded}</strong></div>
            <div className="gfx-metric-wide">
              <span>Bloom Mode</span><strong data-testid="bloom-mode-readout">{stats.bloomMode}</strong>
            </div>
            <div className="gfx-metric-wide">
              <span>Height Tex</span><strong>{stats.heightFormatLabel}</strong>
            </div>
            <div className="gfx-metric-wide">
              <span>GPU</span><strong>{stats.gpuLabel}</strong>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
