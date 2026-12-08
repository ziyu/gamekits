#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
NATIVE_DIR="$APP_DIR/native"
BIN_PATH="$NATIVE_DIR/target/release/gamekits-wgpu-host"
BUNDLE_PATH="$APP_DIR/dist/game-bundle.js"
ASSETS_DIR="$APP_DIR/assets"

# Auto-detect installed rustup toolchain bin without modifying global ~/.cargo/bin
if ! command -v cargo >/dev/null 2>&1; then
  for candidate in \
    "$HOME/.rustup/toolchains/1.94.1-aarch64-apple-darwin/bin" \
    "$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/bin" \
    "$HOME"/.rustup/toolchains/*/bin; do
    if [ -x "$candidate/cargo" ] && [ -x "$candidate/rustc" ]; then
      export PATH="$candidate:$PATH"
      break
    fi
  done
fi

if [ ! -f "$ASSETS_DIR/beacon-monument.glb" ] || [ ! -f "$ASSETS_DIR/orbital-drone.glb" ] || [ ! -f "$ASSETS_DIR/guardian-walker.glb" ]; then
  node "$APP_DIR/scripts/generate-glb-assets.mjs"
fi

if [ ! -f "$BUNDLE_PATH" ] || [ "${WGPU_REBUILD_BUNDLE:-0}" = "1" ]; then
  node "$APP_DIR/scripts/build-bundle.mjs"
fi

if [ ! -x "$BIN_PATH" ] || [ "${WGPU_REBUILD_NATIVE:-0}" = "1" ]; then
  if ! command -v cargo >/dev/null 2>&1; then
    echo "Error: cargo not found. Install Rust or ensure ~/.rustup/toolchains/*/bin exists." >&2
    exit 1
  fi
  (cd "$NATIVE_DIR" && cargo build --release)
fi

exec "$BIN_PATH" --bundle "$BUNDLE_PATH" --assets-dir "$ASSETS_DIR" "$@"
