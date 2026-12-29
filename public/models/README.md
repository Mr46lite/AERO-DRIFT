# Custom Jet `.glb` Drop-In Models

Place any custom jet model (e.g. `custom-jet.glb`) in this folder and pass its URL to `loadCustomJetRig('/models/custom-jet.glb')` via `src/assets/JetModelProvider.ts`.

Expected orientation: nose pointing along `-Z`, wingspan along `±X`, canopy up along `+Y`.

Optional named empty/socket nodes for automatic VFX anchoring:
- `Socket_Nozzle_L`, `Socket_Nozzle_R` (shock diamonds + exhaust plumes)
- `Socket_Wingtip_L`, `Socket_Wingtip_R` (high-G vortex ribbons)
- `Socket_Vapour` (transonic Prandtl-Glauert cone)
- `Surface_Aileron_L`, `Surface_Aileron_R`, `Surface_Elevator_L`, `Surface_Elevator_R`, `Surface_Rudder_L`, `Surface_Rudder_R`
