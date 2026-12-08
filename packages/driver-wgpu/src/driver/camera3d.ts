import {
  cloneCameraState3D,
  normalizeCameraState3D,
  screenToRay3D,
  screenToWorld3D,
  worldToScreen3D,
  type CameraAdapter3D,
  type CameraState3D
} from "@gamekits/camera-core";
import { GameError } from "@gamekits/core";
import { WGPU_CAMERA_STRIDE } from "./types";

const DEG_TO_RAD = Math.PI / 180;

export type WgpuCameraAdapterOptions = {
  cameraBuffer: Float32Array;
  onCameraUpdated?(): void;
};

export function packCameraState3D(target: Float32Array, state: CameraState3D): void {
  if (target.length < WGPU_CAMERA_STRIDE) {
    throw new GameError(
      "driver.wgpu.camera_buffer_too_small",
      `Camera buffer requires at least ${WGPU_CAMERA_STRIDE} floats`,
      { length: target.length }
    );
  }

  const aspect = state.viewport.height > 0 ? state.viewport.width / state.viewport.height : 1;

  target[0] = state.position.x;
  target[1] = state.position.y;
  target[2] = state.position.z;
  target[3] = state.zoom;
  target[4] = state.target.x;
  target[5] = state.target.y;
  target[6] = state.target.z;
  target[7] = aspect;
  target[8] = state.up.x;
  target[9] = state.up.y;
  target[10] = state.up.z;

  if (state.projection.kind === "perspective") {
    target[11] = 0;
    target[12] = state.projection.fovDegrees * DEG_TO_RAD;
    target[13] = state.projection.near;
    target[14] = state.projection.far;
  } else {
    target[11] = 1;
    target[12] = state.projection.height;
    target[13] = state.projection.near;
    target[14] = state.projection.far;
  }

  target[15] = state.viewport.width;
}

/**
 * camera-core owns CameraState3D normalization and projection math;
 * driver-wgpu only packs normalized state into the shared Float32Array camera buffer.
 */
export function createWgpuCameraAdapter3D(options: WgpuCameraAdapterOptions): CameraAdapter3D {
  let state: CameraState3D | undefined;

  const requireState = (): CameraState3D => {
    if (!state) {
      throw new GameError(
        "camera.state_unavailable",
        "Apply a 3D camera state before projecting points"
      );
    }
    return state;
  };

  return {
    applyCameraState(candidate) {
      const next = normalizeCameraState3D(candidate);
      packCameraState3D(options.cameraBuffer, next);
      state = next;
      options.onCameraUpdated?.();
    },
    getState: () => (state ? cloneCameraState3D(state) : undefined),
    worldToScreen: (point) => worldToScreen3D(requireState(), point),
    screenToRay: (point) => screenToRay3D(requireState(), point),
    screenToWorld: (point, plane) => screenToWorld3D(requireState(), point, plane)
  };
}
