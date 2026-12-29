# AERO//DRIFT

A high-performance, 100% offline-capable **3D web-based explorative jet racing game** built with **React**, **TypeScript**, **Vite**, and **Three.js (WebGL2)** — also packaged as a standalone **Android APK** via **Capacitor 7**. Every terrain heightfield, PBR texture, sky/IBL environment, modular outpost structure, VFX shader, and procedural Web Audio layer is generated at runtime with zero external asset URLs.

[![Download Android APK](https://img.shields.io/badge/Download_Android_APK-AERO--DRIFT--debug.apk-00e5ff?style=for-the-badge&logo=android&logoColor=060b12)](https://github.com/Mr46lite/AERO-DRIFT/releases/latest/download/AERO-DRIFT-debug.apk)

*Direct `.apk` download (Android 6.0+ / API 23+, sideloadable debug build — no sign-in or `.zip` extraction required). Also available on the [Releases page](https://github.com/Mr46lite/AERO-DRIFT/releases/latest).*

## Features

### Flight Physics & Gameplay
- **Gimbal-Lock-Free Quaternion Flight**: Fixed 120 Hz quaternion integration (`pitch`, `roll`, `yaw`) with banking, lift/drag feel, angular damping, and accumulator interpolation between physics ticks for smooth rendering at 60–144+ Hz.
- **Desktop Cursor Flight + Keyboard + Mobile Touch**:
  - Desktop virtual-stick cursor steering (`4.5%` radial deadzone, `pow(1.35)` curve, `Invert Y`, toggleable with `V`), smooth HUD-hover decay, keyboard override with wake threshold, guarded chorded `LMB`/`RMB` inputs, and rate-normalized scroll-wheel throttle.
  - **Mobile Tap-Play UI** (auto-enabled on Capacitor native, `<= 768px`, compact landscape `<= 960x520`, or coarse-pointer devices; manual **UI Mode** toggle between `Mobile Tap-Play` and `Desktop` in Settings / `GFX / LAB`):
    - **Mode B — 4-Button Landscape Tap-Play (default):** balanced thumb clusters with bottom-left `◀`/`▶` + inboard `BRAKE` and bottom-right stacked `▲`/`▼` + inboard `BOOST` and contextual `SWARM`, progressive hold-to-ramp curves (`Smooth` / `Linear` / `Snappy`), smooth neutral decay, and independent per-`pointerId` multi-touch.
    - **Mode A — Touch-Follow (Drag-Anywhere):** drag anywhere on the canvas to steer the jet nose, paired with large `BRAKE`, `BOOST`, and contextual `SWARM` buttons.
    - Auto-throttle is enabled by default in Mobile Tap-Play (with `BOOST` / `BRAKE` overrides and a toggle in the Pause/Settings drawer).
- **Sole-Lock Swarm Missiles**: Pop-up Swarm arm button appears only when a **single** AI jet sits inside the forward dot-product cone (hidden/blocked at `0` or `2+` targets). Separate arm (`Q`) and launch (`F` / `Space` / `LMB`) steps with a `220 ms` disarm grace window and `Quaternion.slerp` homing salvos.
- **3-Lap Race & Free Roam**: Ordered canyon/island checkpoint gates, wrong-way hysteresis guidance, terrain-cleared checkpoint reset (`Backspace`), pause/restart, and `localStorage` best-lap persistence.

### Procedural World & Rendering Pipeline
- **Hydraulic Erosion & Geometry Clipmaps**: Droplet-based hydraulic erosion runs in a Web Worker feeding concentric clipmap LOD rings, triplanar slope/height texture splatting, and an analytically flattened coastal runway.
- **Wave Function Collapse & Interior Mapping**: Procedural outpost towers and race gate arches built with a WFC solver, extended hillside foundations, and fake 3D parallax interior-mapping shaders.
- **Multi-Biome Instancing & Orthogonal LOD**: Spatially chunked `InstancedMesh` scatter (sandstone outcrops, pines with cross-quad impostors, canyon scrub, desert hoodoo spires, radar masts, hub-pivoted spinning wind turbines, animated runway strobes, and SSS clouds) with `920 m` / `980 m` hysteresis LOD and `Box3` frustum + horizon occlusion culling.
- **WebGL2 Post-Processing & VFX**:
  - Sky-synced procedural PMREM IBL, Rayleigh scattering sky dome, soft PCF shadows, and half-resolution `y = 0` planar ocean reflections.
  - Half-res SSAO, quarter-res crepuscular god rays, Dual-Kawase bloom (with automatic `HDR` / `LDR-Safe` adaptation), localized exhaust heat shimmer, velocity-scaled radial motion blur, ACES Filmic grading, and FXAA 3.11.
  - Twin Mach shock-diamond exhaust cores, Prandtl-Glauert transonic vapour cone, expanding sonic-boom shockwave ring, helical wingtip vortices, GPU-wrapped ambient dust/speed streaks, and multi-stage explosions.
  - Respects `prefers-reduced-motion: reduce` and includes live **Mobile / Low / Medium / High / Ultra** presets plus per-feature toggles. The **Mobile** preset auto-selects on mobile/touch HDR WebGL2 GPUs, capping `devicePixelRatio` at `1.5` and disabling heavy passes (`SSAO`, planar reflections, shadows, god rays, bloom, motion blur) by default.

### Procedural Web Audio
- Dual detuned turbine oscillators, low-end sub-rumble, waveshaped crackling afterburner roar with LFO flutter, canopy wind rush, high-G/low-altitude airframe groan, stereo-panned Doppler gate/flyby whooshes, Swarm lock/armed/blocked cues, staggered missile snaps, and voice-capped explosions — all muted cleanly on pause and tab switch.

## Controls

| Action | Desktop | Mobile Tap-Play |
| --- | --- | --- |
| Pitch / Roll | Mouse steering (default on desktop) or `W`/`S`/`A`/`D` / Arrow keys | Mode B: `◀`/`▶` (roll) & `▲`/`▼` (pitch) · Mode A: Drag anywhere |
| Yaw | `E` / `Z` | — |
| Throttle | Mouse wheel or `+` / `-` | Auto-throttle (default on, toggle in Settings) |
| Afterburner Boost | `RMB` (hold) or `Shift` | `BOOST` button |
| Airbrake | `C` or `Ctrl` | `BRAKE` button |
| Arm / Disarm Swarm | `Q` (or `LMB` when ready) | Pop-up `SWARM` button |
| Fire Salvo | `F`, `Space`, or `LMB` (when armed) | `SWARM` / `FIRE SALVO` button |
| Toggle Cursor Flight | `V` | Switch Mode A / Mode B in Pause/Settings drawer |
| Reset to Last Gate | `Backspace` (during active race) | — |
| Mute Audio | `M` | Audio toggle in Pause/Settings drawer |
| Pause / Restart | `Esc` or `P` / `R` | `Pause` button or Android Back button / `Restart` in drawer |

## Tech Stack

- **React 19** + **TypeScript 5.8**
- **Three.js 0.176.0** (pinned, custom GLSL shaders, vanilla WebGL2 engine)
- **Vite 6** + **Vitest 3** (`jsdom` + `@testing-library/react`)
- **Capacitor 7** (`com.mr46lite.aerodrift`, Android API 23–35, `sensorLandscape`, immersive fullscreen, `@capacitor/app` back-button & lifecycle pause, `@capacitor/haptics`, `@capacitor/status-bar`, `@capacitor-community/keep-awake`)

## Getting Started

```bash
npm install
npm run dev
```

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Type-check (`tsc -b`) and build production bundle to `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm test` | Run all Vitest unit test suites (`vitest run`) |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run cap:sync` | Build `dist/` and sync web assets & plugins into `android/` |
| `npm run cap:open` | Open the `android/` project in Android Studio |

## Android APK Build

- **Direct Download (Recommended):** Grab the latest build immediately from the rolling GitHub Release:
  - **[Download `AERO-DRIFT-debug.apk`](https://github.com/Mr46lite/AERO-DRIFT/releases/latest/download/AERO-DRIFT-debug.apk)** (Android 6.0+ / API 23+, automatically updated on every push to `main` / `master`)
  - Or browse [Releases](https://github.com/Mr46lite/AERO-DRIFT/releases) / [Actions artifacts](https://github.com/Mr46lite/AERO-DRIFT/actions/workflows/build-apk.yml) (`.zip` archive, 30-day retention).
- **Automated CI Build:** `.github/workflows/build-apk.yml` runs on pushes to `main` / `master` and manual `workflow_dispatch` using Node 22, JDK 21, and Android SDK 35 (`npm ci --ignore-scripts`, `npm test`, `npm run build`, `npx cap sync android`, `./gradlew assembleDebug --no-daemon`), then uploads the artifact and updates the `android-latest` release.
- **Local Gradle build (requires JDK 21 + Android SDK 35):**
  ```bash
  npm run cap:sync
  cd android && ./gradlew assembleDebug --no-daemon
  ```
  Output: `android/app/build/outputs/apk/debug/app-debug.apk` (or run `npm run cap:open` to launch Android Studio).

## Project Structure

```text
.github/workflows/   CI workflow (build-apk.yml) producing AERO-DRIFT-debug.apk
android/             Capacitor 7 Android project (com.mr46lite.aerodrift, sensorLandscape, adaptive icons)
capacitor.config.ts  Capacitor app ID, WebView background, and StatusBar configuration
public/models/       Drop-in hook documentation for optional external .glb jet models
src/
  assets/            Procedural jet rig & synthesized PBR texture library
  config/            Flight tuning, graphics presets (incl. Mobile), mobile prefs, and world constants
  core/              GameEngine loop, InputManager, mobileSteering, nativeBridge, AudioEngine, gpuCaps, TelemetryBridge
  gameplay/          RaceManager, SwarmLockSystem, AIJetController, MissileSystem
  physics/           120 Hz quaternion FlightPhysics, ChaseCamera, CollisionSystem, scratch pool
  render/            RenderPipeline, PlanarReflectionPass, OcclusionCuller, JetVfxRig, ParticleSystem, SkyIBLManager
  shaders/           GLSL shaders (terrain, sky, water, interior map, SSS, bloom, SSAO, god rays, composite, FXAA, VFX)
  styles/            Responsive desktop & safe-area mobile HUD styling
  ui/                React HUD overlay, MobileTapControls, TouchFollowLayer, MobileSettingsDrawer, CursorReticle, TargetBrackets, SwarmButton, GraphicsPanel
  world/             Hydraulic erosion worker, GeometryClipmaps, InstancedWorld, WFC structures
tests/               14 Vitest suites covering physics, cursor guards, Mobile Tap-Play steering, Swarm lock, shaders, culling, audio, and UI
```

## Notes

- Zero per-frame `new THREE.Vector3` / `Quaternion` / `Matrix4` allocations inside hot `requestAnimationFrame` paths.
- Hardware/extension fallbacks degrade gracefully when float render targets or float linear filtering are unavailable.
- Check `public/models/README.md` for replacing the procedural jet mesh with a custom `.glb` model.
