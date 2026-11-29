import { GameError } from "@gamekits/core";
import type { CameraState3D } from "./types";
import {
  cameraFinite,
  cameraVector,
  crossCameraVector,
  normalizeCameraVector,
  subtractCameraVector
} from "./vectors";

export function cloneCameraState3D(state: CameraState3D): CameraState3D {
  return {
    ...state,
    position: { ...state.position },
    target: { ...state.target },
    up: { ...state.up },
    viewport: { ...state.viewport },
    projection: { ...state.projection }
  };
}

/** Validate a complete candidate before a controller or driver commits any state. */
export function normalizeCameraState3D(state: CameraState3D): CameraState3D {
  if (!state || (state.mode !== "free" && state.mode !== "follow")) {
    throw new GameError("camera.invalid_state", "Unknown camera mode");
  }
  const position = cameraVector(state.position, "position");
  const target = cameraVector(state.target, "target");
  const up = normalizeCameraVector(cameraVector(state.up, "up"), "up");
  const forward = normalizeCameraVector(subtractCameraVector(target, position), "target-position");
  normalizeCameraVector(crossCameraVector(forward, up), "view-up basis");
  for (const [field, value] of [
    ["viewport.width", state.viewport?.width],
    ["viewport.height", state.viewport?.height],
    ["zoom", state.zoom]
  ] as const) {
    if (cameraFinite(value, field) <= 0)
      throw new GameError("camera.invalid_state", "Camera dimensions and zoom must be positive", {
        field,
        value
      });
  }
  const projection = state.projection;
  if (!projection || (projection.kind !== "perspective" && projection.kind !== "orthographic")) {
    throw new GameError("camera.invalid_projection", "Unknown camera projection");
  }
  if (
    cameraFinite(projection.near, "near") <= 0 ||
    cameraFinite(projection.far, "far") <= projection.near
  ) {
    throw new GameError(
      "camera.invalid_projection",
      "Camera clipping planes must satisfy 0 < near < far"
    );
  }
  if (projection.kind === "perspective") {
    const fov = cameraFinite(projection.fovDegrees, "fovDegrees");
    if (fov <= 0 || fov >= 180)
      throw new GameError(
        "camera.invalid_projection",
        "Vertical field of view must be between 0 and 180 degrees"
      );
  } else if (cameraFinite(projection.height, "height") <= 0) {
    throw new GameError("camera.invalid_projection", "Orthographic height must be positive");
  }
  const aspect = state.viewport.width / state.viewport.height;
  const halfHeight =
    projection.kind === "perspective"
      ? Math.tan((projection.fovDegrees * Math.PI) / 360)
      : projection.height / 2;
  const effectiveHalfHeight = halfHeight / state.zoom;
  const effectiveHalfWidth = effectiveHalfHeight * aspect;
  const depthSpan = projection.far - projection.near;
  const projectionValues = [
    aspect,
    halfHeight,
    2 * halfHeight * aspect,
    effectiveHalfHeight,
    effectiveHalfWidth,
    1 / effectiveHalfHeight,
    1 / effectiveHalfWidth,
    2 / depthSpan,
    (projection.far + projection.near) / depthSpan
  ];
  if (projection.kind === "perspective") {
    projectionValues.push(
      (2 * projection.near * halfHeight) / state.zoom,
      ((2 * projection.near * halfHeight) / state.zoom) * aspect,
      (2 * projection.far * projection.near) / depthSpan
    );
  }
  for (const value of projectionValues) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new GameError(
        "camera.invalid_projection",
        "Camera projection dimensions must remain finite and positive"
      );
    }
  }
  if (
    state.targetEntity !== undefined &&
    !(
      (typeof state.targetEntity === "string" && state.targetEntity.length > 0) ||
      (typeof state.targetEntity === "number" && Number.isFinite(state.targetEntity))
    )
  ) {
    throw new GameError("camera.invalid_state", "Invalid follow entity identity");
  }
  return cloneCameraState3D({ ...state, position, target, up });
}
