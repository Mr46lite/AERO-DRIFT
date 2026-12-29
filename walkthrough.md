# AERO//DRIFT — v5 Hardening & Desktop Cursor Flight Walkthrough

Verified independently on **2026-12-28** inside `c:\Users\krish\OneDrive\Documents\Work\Projects\Jet Game` against the live preview server (`http://127.0.0.1:4173/`, `task-141`).

## Independent Audit Findings & Fixes Applied

Auditing the external v5 implementation and inspecting it continuously in Playwright uncovered **11 real issues** that were fixed at root cause, tested, rebuilt, and re-verified live:

1. **W3C chorded `RMB` + `LMB` press bug (`src/core/InputManager.ts`)** — Holding Right-Click (Afterburner Boost) and pressing Left-Click (Arm/Fire Swarm) emits `pointermove` with updated `buttons` bitmasks (`2 → 3 → 2`), not a second `pointerdown`. Added `prevMouseButtons` transition detection in `onPointerMove` (and cleared cleanly on `pointercancel`, `blur`, and `clearCursorActions(true)`) so chorded `LMB` arms on click 1, fires on click 2, and preserves `AFTERBURNER` throughout.
2. **Mobile `375×812` `FIRE SALVO` overlap (`src/ui/HudOverlay.tsx`, `src/styles/hud.css`)** — When armed on mobile, `FIRE SALVO` pushed `.touch-actions` upward to `y=646px`, overlapping `.thrust-bars` (`y=645.7..676px`). Added `.has-mobile-fire` on `.hud-root` to raise `.hud-bottom` padding from `136px` to `180px` only while `FIRE SALVO` is visible, restoring a crisp **`14.00px`** gap.
3. **Shattered rock outcrop geometry (`src/world/InstancedWorld.ts`)** — Non-indexed `DodecahedronGeometry` vertices received independent `rng.next()` offsets per triangle corner, tearing rocks into black shards. Cached deterministic jitter by quantized `(x, y, z)` corner position so shared corners stay welded.
4. **Floating hillside WFC outposts (`src/world/wfc/StructureBuilder.ts`)** — Outposts sampled only their center elevation, leaving corners floating on steep flanks. Extended concrete foundations downward to the lowest footprint corner (`min(lowestCornerY, siteY - 3.2)`, capped at `36m`).
5. **WebGL shader warning `X4000` (`src/shaders/terrainSplat.glsl.ts`)** — ANGLE/HLSL emitted `warning X4000: use of potentially uninitialized variable (f_evalTerrain)` due to an early `return` inside `if`. Rewrote `evalTerrain()` with a single `result` variable and single `return`.
6. **`favicon.ico` 404 console error (`index.html`)** — Added an inline SVG data-URI favicon.
7. **Wheel throttle `Math.sign` & burst guard (`src/core/InputManager.ts`)** — Replaced raw normalized `deltaY` with `if (e.deltaY === 0) return;`, `45ms` smooth-trackpad burst guard, and `-Math.sign(e.deltaY) * 0.05`. Added `'KeyE'` and `'KeyZ'` to `KEYBOARD_AXIS_CODES`.
8. **Dynamic desktop/narrow resize pointer detection (`src/core/InputManager.ts`)** — `isDesktopPointer` was frozen at construction time; loading narrow and resizing to `1440×900` left `MOUSE: ON` permanently missing. Added a `window` `resize` listener that re-syncs pointer mode across viewport breakpoints.
9. **Checkpoint chime timer leak (`src/core/AudioEngine.ts`)** — Tracked the `80ms` `playCheckpoint()` `setTimeout` handle and cleared it in `setPaused(true)`, `setHidden(true)`, and `dispose()`.
10. **Action/boost hygiene on pause, countdown & visibility (`src/core/GameEngine.ts`)** — Gated `toggleSwarm`/`fireSwarm` to `'racing' || 'freeroam'` and cleared `mouseBoost` via `clearCursorActions(true)` on hide, pause, restart, reset, finish, and scenario switches.
11. **Key-hints contrast (`src/styles/hud.css`)** — Added a translucent dark pill backdrop to `.hud-key-hints` so bottom hints remain legible over bright sky.

Also verified intact from the initial v5 pass: `"three": "0.176.0"` and `"@types/three": "0.176.0"` pinned in `package.json`, `NearestFilter` + `generateMipmaps = false` + pre-`floor()` clamped manual bilinear height sampling, `resolveBloomConfig` (`HDR` / `LDR-Safe`), exact piecewise IEC 61966-2-1 `linearToSrgb`, Rec.709 FXAA 3.11 without `#include <colorspace_fragment>`, `Box3` combined AABBs with `85m` inside/near bypass and frustum-only reflection bypass, `220ms` Swarm disarm grace window (instant `BLOCKED_MULTI`), behind-camera `TargetBrackets` guard, `wrongWay` hysteresis, terrain-cleared `getCrashResetPose`, guarded `localStorage`, and `0` hot-loop `new THREE.(Vector3|Quaternion|Matrix4)` allocations.

## Verification Evidence

### Automated Tests (`npx vitest run`)
- **12 test files passed, 32 tests passed** (`VITEST_EXIT=0`, 5.37s) — including regression coverage in `tests/inputCursor.test.ts` (chorded `RMB`+`LMB`, `Math.sign` wheel burst guard, `KeyE`/`KeyZ`, `clearCursorActions(true)`) and `tests/audioEngine.test.ts` (`clearTimeout` on pause).

### Production Build (`npm run build`)
- `tsc -b && vite build` passed (`BUILD_EXIT=0`, 2.47s):
  - `dist/index.html` `0.96 kB`
  - `dist/assets/terrainWorker-DMLOvv-9.js` `5.83 kB`
  - `dist/assets/index-CJgyoPfW.css` `15.44 kB`
  - `dist/assets/react-DHz4kLit.js` `12.46 kB`
  - `dist/assets/index-DQgy7dpD.js` `393.00 kB`
  - `dist/assets/three-DGoEjZYm.js` `512.28 kB` (pre-existing Three.js chunk > 500 kB warning)

### Live Playwright Verification (`http://127.0.0.1:4173/`)
- **Console / WebGL health**:
  - Desktop `1440×900`: **`0` errors, `0` warnings**
  - Mobile `375×812` (`hasTouch: true, isMobile: true`): **`0` errors, `0` warnings**
- **Desktop `1440×900`**:
  - `MOUSE: ON` pill visible; `Bloom Mode: HDR`; `Height Tex: RGBA32F (hw linear)`; `54 FPS` on High preset at startup screenshot.
  - `CursorReticle` + tether + puck all `pointer-events: none` (`elementAtPuck === "CANVAS"`), direct DOM `transform`/`opacity` updates (`0.9` over canvas, `0.35` decaying over `GFX / LAB`).
  - Keyboard wake suppression verified: `5px` move keeps reticle hidden (`opacity: "0"`), `30px` move restores (`opacity: "0.9"`).
  - Swarm cone rules verified: `0 Ahead` hidden (`0` buttons), `2 Ahead` hidden (`SWARM BLOCKED [2 IN CONE]`), `1 Ahead` popped up (`SWARM READY`).
  - Standalone `LMB` exclusive arm-then-fire verified (`SWARM ARMED` → `SWARM RELOADING 3.5s`).
  - Chorded `RMB` + `LMB` verified (`AFTERBURNER` active → 1st `LMB` arms + `fireVisible: true` + `AFTERBURNER` → 2nd `LMB` fires `SWARM RELOADING 3.4s` + `AFTERBURNER` → release over `GFX / LAB` drops to `BOOST`).
  - Wheel throttle `Math.sign` verified (`THR 56%` → `THR 71%` on 3 small `-10px` scrolls).
  - `V` (`MOUSE: OFF`) disables wheel throttle and stops preventing `contextmenu`.
  - `Esc` pause modal opens; `Backspace` ignored while paused and during countdown; `KeyR` restarts cleanly at `ALT 52`.
  - Dynamic narrow (`500×800`) → desktop (`1440×900`) resize hides then restores `MOUSE: ON`.
- **Mobile `375×812` (`hasTouch: true, isMobile: true`)**:
  - `finePointer: false`, `scrollWidth: 375`, `mouseToggleCount: 0`.
  - Armed `FIRE SALVO` pinned above `BOOST`: `gapThrustToFire: 14.00px`, `gapFireToBoost: 8.00px`, zero overlap.

````carousel
![Desktop 1440x900 after fixes — welded sandstone rocks, grounded hillside outposts, readable key-hints pill, 54 FPS High preset](C:/Users/krish/.gemini/antigravity/brain/c7ce9f84-3e40-4c51-8496-07e24d8a31ab/v5_desktop_1440.png)
<!-- slide -->
![Mobile 375x812 touch (armed) — FIRE SALVO cleanly above BOOST with 14px gap below thrust bars, MOUSE pill hidden](C:/Users/krish/.gemini/antigravity/brain/c7ce9f84-3e40-4c51-8496-07e24d8a31ab/v5_mobile_armed_375_fixed.png)
````

## Skipped / Not Checked & Risks
- **CodeRabbit CLI review**: Skipped (`coderabbit` is not installed on this machine).
- **Audio & `visibilitychange` ear/tab-switch check**: Verified via unit test mocks (`AudioEngine.test.ts`), not audible hardware playback or OS-level tab minimization.
- **`LDR-Safe` (`RGBA8`) bloom & `packedRgba8` height fallback**: Verified via unit tests (`renderPipelineConfig.test.ts`, `heightFallback.test.ts`); this machine exposes `RGBA32F (hw linear)` + `HDR`, so fallback shaders were not executed on real legacy GPU hardware.
- **Bundle chunk warning**: `dist/assets/three-*.js` is `512.28 kB` (pre-existing Three.js vendor chunk).
- **Minor HUD cosmetic note**: Two distant AI target labels (`VIPER-2` / `TALON-4`) can momentarily overlap when both sit near center screen in `race` mode; left unchanged as out of scope for this hardening pass.
