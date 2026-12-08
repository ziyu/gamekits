# `wgpu-native-demo` (Native wgpu + Dual JS Engine Spike)

Pure TypeScript 3D ECS demo using `@gamekits/app-host`, `@gamekits/asset`, `@gamekits/game-runtime`, `@gamekits/world-koota`, `@gamekits/camera-core`, `@gamekits/input-core`, `@gamekits/ui-core`, and `@gamekits/driver-wgpu`, executed inside a native Rust host (`wgpu 24` + `winit 0.30` + `gltf 1.4` + `egui 0.31` + dual embedded **V8** and **QuickJS-NG** JS engines).

## One-Step Launch (Desktop Window)

Default launches with **V8** (`--js-engine v8`):

```bash
bash apps/wgpu-native-demo/scripts/run-native.sh
```

Switch JS engine backend at runtime with `--js-engine`:

```bash
# V8 (default)
bash apps/wgpu-native-demo/scripts/run-native.sh --js-engine v8 --entities 5000

# QuickJS-NG
bash apps/wgpu-native-demo/scripts/run-native.sh --js-engine quickjs --entities 5000
```

Or via pnpm workspace script:

```bash
corepack pnpm --filter wgpu-native-demo start:native -- --js-engine v8
corepack pnpm --filter wgpu-native-demo start:native -- --js-engine quickjs
```

## Native `egui` HUD & Controls

The top-left native HUD is rendered by `egui-wgpu` on top of the 3D Cook-Torrance PBR pass and is declaratively driven by `@gamekits/ui-core` in TypeScript (zero WebView). Pointer/keyboard events consumed by the HUD do not leak to the 3D camera.

- **HUD Buttons** (routed back to TS `@gamekits/ui-core` + Koota ECS):
  - `200` / `2K` / `5K` / `10K`: hot-switch live ECS entity count
  - `Pause [Space]` / `Resume [Space]`: pause or resume ECS simulation
  - `Reset Cam [R]`: reset 3D camera view
  - `Hide [H]` / `Show HUD [H]`: toggle `@gamekits/ui-core` HUD panel visibility
  - `Mesh: PBR GLB` / `Cube`: hot-switch between loaded `.glb` meshes (`beacon-monument.glb`, `orbital-drone.glb`) and classic built-in geometry
  - `PBR: Metallic` / `Matte` / `Neon`: live-switch Cook-Torrance metallic/roughness/emissive presets
- **Keyboard & Mouse**:
  - `W` / `A` / `S` / `D` or Arrow keys: pan camera horizontally
  - `Q` / `E`: move camera down / up
  - Left mouse drag (outside HUD): orbit camera
  - Mouse wheel (outside HUD): dolly zoom
  - `1` / `2` / `3` / `4`: hot-switch ECS entity count (`200` / `2,000` / `5,000` / `10,000`)
  - `M`: toggle `PBR GLB` vs `Classic Cube`
  - `R`: reset camera
  - `H`: toggle HUD visibility
  - `Space`: pause / resume simulation
  - `Esc`: quit

## Headless Real-GPU Benchmark & PNG Capture

```bash
# V8 headless benchmark + PNG evidence
bash apps/wgpu-native-demo/scripts/run-native.sh --js-engine v8 --headless --frames 120 --warmup 25 --entities 2000 --screenshot-dir /tmp/gamekits-wgpu-phase2-evidence

# QuickJS-NG headless benchmark (same TS bundle & Metal GPU scene)
bash apps/wgpu-native-demo/scripts/run-native.sh --js-engine quickjs --headless --frames 120 --warmup 25 --entities 2000

# Optional pure 3D pass without egui HUD
bash apps/wgpu-native-demo/scripts/run-native.sh --js-engine v8 --headless --no-ui --frames 120 --warmup 25 --entities 10000
```

## Regenerating Deterministic PBR `.glb` Assets

```bash
corepack pnpm --filter wgpu-native-demo generate:assets
```
