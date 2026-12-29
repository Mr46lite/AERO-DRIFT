# AERO//DRIFT

A high-performance, 100% offline-capable **3D web-based explorative jet racing game** built with **React**, **TypeScript**, **Vite**, and **Three.js (WebGL2)**. Every terrain heightfield, PBR texture, sky/IBL environment, modular outpost structure, VFX shader, and procedural Web Audio layer is generated at runtime with zero external asset URLs.

## Features

### Flight Physics & Gameplay
- **Gimbal-Lock-Free Quaternion Flight**: Fixed 120 Hz quaternion integration (`pitch`, `roll`, `yaw`) with banking, lift/drag feel, angular damping, and accumulator interpolation between physics ticks for smooth rendering at 60–144+ Hz.
- **Desktop Cursor Flight + Keyboard + Mobile Touch**:
  - Desktop virtual-stick cursor steering (`4.5%` radial deadzone, `pow(1.35)` curve, `Invert Y`, toggleable with `V`), smooth HUD-hover decay, keyboard override with wake threshold, guarded chorded `LMB`/`RMB` inputs, and rate-normalized scroll-wheel throttle.
  - Full mobile touch controls (`<= 768px` / coarse pointer) with thumb stick, `BOOST`, `BRAKE`, and contextual `FIRE SALVO`.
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
  - Respects `prefers-reduced-motion: reduce` and includes live **Low / Medium / High / Ultra** presets plus per-feature toggles.

### Procedural Web Audio
- Dual detuned turbine oscillators, low-end sub-rumble, waveshaped crackling afterburner roar with LFO flutter, canopy wind rush, high-G/low-altitude airframe groan, stereo-panned Doppler gate/flyby whooshes, Swarm lock/armed/blocked cues, staggered missile snaps, and voice-capped explosions — all muted cleanly on pause and tab switch.

## Controls

| Action | Desktop | Mobile |
| --- | --- | --- |
| Pitch / Roll | Mouse steering (default on desktop) or `W`/`S`/`A`/`D` / Arrow keys | Left thumb stick |
| Yaw | `E` / `Z` | — |
| Throttle | Mouse wheel or `+` / `-` | — |
| Afterburner Boost | `RMB` (hold) or `Shift` | `BOOST` button |
| Airbrake | `C` or `Ctrl` | `BRAKE` button |
| Arm / Disarm Swarm | `Q` (or `LMB` when ready) | Pop-up `SWARM` button |
| Fire Salvo | `F`, `Space`, or `LMB` (when armed) | `FIRE SALVO` button |
| Toggle Cursor Flight | `V` | — |
| Reset to Last Gate | `Backspace` (during active race) | — |
| Mute Audio | `M` | `SFX` pill |
| Pause / Restart | `Esc` or `P` / `R` | — |

## Tech Stack

- **React 19** + **TypeScript 5.8**
- **Three.js 0.176.0** (pinned, custom GLSL shaders, vanilla WebGL2 engine)
- **Vite 6** + **Vitest 3** (`jsdom` + `@testing-library/react`)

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

## Project Structure

```text
public/models/       Drop-in hook documentation for optional external .glb jet models
src/
  assets/            Procedural jet rig & synthesized PBR texture library
  config/            Flight tuning, graphics presets, and world constants
  core/              GameEngine loop, InputManager, AudioEngine, gpuCaps, TelemetryBridge
  gameplay/          RaceManager, SwarmLockSystem, AIJetController, MissileSystem
  physics/           120 Hz quaternion FlightPhysics, ChaseCamera, CollisionSystem, scratch pool
  render/            RenderPipeline, PlanarReflectionPass, OcclusionCuller, JetVfxRig, ParticleSystem, SkyIBLManager
  shaders/           GLSL shaders (terrain, sky, water, interior map, SSS, bloom, SSAO, god rays, composite, FXAA, VFX)
  styles/            Responsive desktop & mobile HUD styling
  ui/                React HUD overlay, CursorReticle, TargetBrackets, SwarmButton, GraphicsPanel, TouchControls
  world/             Hydraulic erosion worker, GeometryClipmaps, InstancedWorld, WFC structures
tests/               13 Vitest suites covering physics, cursor guards, Swarm lock, shaders, culling, audio, and UI
```

## Notes

- Zero per-frame `new THREE.Vector3` / `Quaternion` / `Matrix4` allocations inside hot `requestAnimationFrame` paths.
- Hardware/extension fallbacks degrade gracefully when float render targets or float linear filtering are unavailable.
- Check `public/models/README.md` for replacing the procedural jet mesh with a custom `.glb` model.
