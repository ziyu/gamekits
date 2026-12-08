# `wgpu-native-demo` (Experimental Native Spike)

Pure TypeScript 3D ECS demo using `@gamekits/app-host`, `@gamekits/game-runtime`, `@gamekits/world-koota`, `@gamekits/camera-core`, `@gamekits/input-core`, and `@gamekits/driver-wgpu`, executed inside a native Rust host (`wgpu` + `winit` + embedded `rquickjs` / QuickJS-NG).

## One-Step Launch (Desktop Window)

```bash
corepack pnpm --filter wgpu-native-demo start:native
```

Or invoke the launch script directly from the repository root (auto-detects `~/.rustup/toolchains/*/bin` if `cargo` is not on `PATH` and builds the JS bundle / Rust release binary if missing):

```bash
bash apps/wgpu-native-demo/scripts/run-native.sh
```

Override initial entity count (default `2000`):

```bash
bash apps/wgpu-native-demo/scripts/run-native.sh --entities 5000
```

## Controls

- `W` / `A` / `S` / `D` or Arrow keys: pan camera horizontally
- `Q` / `E`: move camera down / up
- Left mouse drag: orbit camera
- Mouse wheel: dolly zoom
- `1` / `2` / `3`: hot-switch ECS entity count (`200` / `2,000` / `5,000`)
- `Space`: pause / resume simulation
- `Esc`: quit

## Headless Real-GPU Benchmark & PNG Capture

```bash
bash apps/wgpu-native-demo/scripts/run-native.sh --headless --frames 90 --entities 2000 --screenshot-dir /tmp/gamekits-wgpu-spike-evidence
```
