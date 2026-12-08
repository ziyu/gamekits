# `wgpu-native-demo` (Native wgpu + Dual JS Engine — Phase 3)

Pure TypeScript 3D ECS demo using `@gamekits/app-host`, `@gamekits/asset`, `@gamekits/animator-core`, `@gamekits/audio-core`, `@gamekits/save`, `@gamekits/game-runtime`, `@gamekits/world-koota`, `@gamekits/camera-core`, `@gamekits/input-core`, `@gamekits/ui-core`, and `@gamekits/driver-wgpu`, executed inside a native Rust host (`wgpu 24` + `winit 0.30` + `gltf 1.4` + `egui 0.31` + `cpal 0.15` + dual embedded **V8** and **QuickJS-NG** JS engines) with zero Web APIs and zero WebView.

## One-Step Launch (Desktop Window)

Default launches with **V8** (`--js-engine v8`) and real native audio output (`cpal` CoreAudio on macOS):

```bash
bash apps/wgpu-native-demo/scripts/run-native.sh
```

Switch JS engine or customize save directory at runtime:

```bash
# V8 (default)
bash apps/wgpu-native-demo/scripts/run-native.sh --js-engine v8 --entities 2000

# QuickJS-NG
bash apps/wgpu-native-demo/scripts/run-native.sh --js-engine quickjs --entities 2000

# Custom save directory & load last saved slot on startup
bash apps/wgpu-native-demo/scripts/run-native.sh --save-dir ./.wgpu-native-saves --load-on-start
```

Or via pnpm workspace script:

```bash
corepack pnpm --filter wgpu-native-demo start:native -- --js-engine v8
corepack pnpm --filter wgpu-native-demo start:native -- --js-engine quickjs
```

## Phase 3 Subsystems

1. **Skeletal Animation + WGSL GPU Skinning (`@gamekits/animator-core` → `@gamekits/driver-wgpu` → `shader.wgsl`)**:
   - Deterministic 10-joint skinned glTF 2.0 character (`assets/guardian-walker.glb`) with `JOINTS_0`, `WEIGHTS_0`, `inverseBindMatrices`, and 3 clips (`idle`, `walk`, `salute`).
   - `@gamekits/animator-core` owns state machine, layer blending, playback clock (`framePolicy: "continuous"`), and markers (`footstep_left`, `footstep_right`, `salute_peak`); Rust evaluates TRS/FK/IBM natively and uploads joint matrices into a GPU storage buffer for 4-bone Linear-Blend Skinning in `shader.wgsl`.
2. **Native Audio Backend (`@gamekits/audio-core` → `WgpuAudioBackend` → Rust `cpal` / Virtual Mixer)**:
   - Deterministic procedural synthesizer (ambient chord BGM pad, mechanical footstep L/R thumps, UI chime, servo salute chime) mixed with spatial distance attenuation & stereo panning computed by `@gamekits/audio-core`.
   - Automatically switches to a deterministic headless virtual mixer under `--headless` or when no audio hardware is available.
3. **Native Atomic Local File Save (`@gamekits/save` → `NativeFileSaveStore` → Rust `save_store.rs`)**:
   - Strict `[A-Za-z0-9._-]` slot validation (blocks path traversal), directory isolation (`--save-dir`), and atomic write (`temp file + fsync + rename`).
   - Captures and restores entity scale, pause state, mesh mode, PBR preset, skeletal animation state, audio BGM/mute/volume, and 3D camera pose.

## Native `egui` HUD & Controls

The top-left native HUD is rendered by `egui-wgpu` on top of the 3D Cook-Torrance PBR pass and is declaratively driven by `@gamekits/ui-core` in TypeScript.

- **HUD Sections**:
  - **Telemetry & Scale**: `200` / `2K` / `5K` / `10K`, `Pause [Space]`, `Reset Cam [R]`, `Hide [H]`, `Mesh: PBR GLB / Cube`, `PBR: Metallic / Matte / Neon`
  - **Animator**: live state (`walk` / `idle`), triggered footstep marker count, `Idle`, `Walk`, and `Action [F]` (one-shot `salute`)
  - **Audio**: output mode (`Native` / `Virtual`), triggered SFX count, `BGM: On/Off`, `Mute`, volume presets (`30%` / `70%` / `100%`)
  - **Save**: `Save [F5]`, `Load [F9]`, and latest slot status
- **Keyboard & Mouse**:
  - `W` / `A` / `S` / `D` or Arrow keys: pan camera horizontally
  - `Q` / `E`: move camera down / up
  - Left mouse drag (outside HUD): orbit camera; Mouse wheel: dolly zoom
  - `1` / `2` / `3` / `4`: hot-switch ECS entity count (`200` / `2,000` / `5,000` / `10,000`)
  - `F`: trigger Guardian Walker `salute` one-shot animation
  - `B`: toggle ambient BGM
  - `U`: toggle audio mute
  - `F5` / `F9`: quick save / quick load (`slot-1`)
  - `M`: toggle `PBR GLB` vs `Classic Cube`; `R`: reset camera; `H`: toggle HUD; `Space`: pause/resume; `Esc`: quit

## Headless Real-GPU Verification & Benchmarks

```bash
# Skinned walk phase screenshots + HUD visual proof
bash apps/wgpu-native-demo/scripts/run-native.sh --js-engine v8 --headless --frames 75 --entities 2000 \
  --screenshot-dir /tmp/gamekits-wgpu-phase3-evidence --screenshot-frames 5,20,35,60

# Cross-process Save/Load E2E (Process 1 writes slot-1, Process 2 cold-boots and restores)
bash apps/wgpu-native-demo/scripts/run-native.sh --js-engine v8 --headless --frames 70 --entities 5000 \
  --set-preset neon --set-anim idle --audio-volume 0.3 --mute-audio \
  --save-dir /tmp/gamekits-wgpu-phase3-save-test --save-at-frame 65

bash apps/wgpu-native-demo/scripts/run-native.sh --js-engine v8 --headless --frames 15 --entities 200 \
  --save-dir /tmp/gamekits-wgpu-phase3-save-test --load-on-start
```

## Regenerating Deterministic PBR & Skinned `.glb` Assets

```bash
corepack pnpm --filter wgpu-native-demo generate:assets
```
