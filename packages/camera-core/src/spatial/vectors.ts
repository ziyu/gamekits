import { GameError } from "@gamekits/core";
import type { CameraVector3 } from "./types";

export function cameraFinite(value: number, field: string): number {
  if (!Number.isFinite(value)) {
    throw new GameError("camera.invalid_state", "Camera values must be finite", { field, value });
  }
  return value;
}

export function cameraVector(value: CameraVector3, field: string): CameraVector3 {
  if (!value || typeof value !== "object") {
    throw new GameError("camera.invalid_state", "Expected a camera vector", { field });
  }
  return {
    x: cameraFinite(value.x, field + ".x"),
    y: cameraFinite(value.y, field + ".y"),
    z: cameraFinite(value.z, field + ".z")
  };
}

export function addCameraVector(a: CameraVector3, b: CameraVector3): CameraVector3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function subtractCameraVector(a: CameraVector3, b: CameraVector3): CameraVector3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scaleCameraVector(value: CameraVector3, scale: number): CameraVector3 {
  return { x: value.x * scale, y: value.y * scale, z: value.z * scale };
}

export function dotCameraVector(a: CameraVector3, b: CameraVector3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function crossCameraVector(a: CameraVector3, b: CameraVector3): CameraVector3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

export function normalizeCameraVector(value: CameraVector3, field: string): CameraVector3 {
  const length = Math.hypot(value.x, value.y, value.z);
  if (!Number.isFinite(length) || length <= 1e-12) {
    throw new GameError("camera.invalid_state", "Camera direction must be nonzero", { field });
  }
  return scaleCameraVector(value, 1 / length);
}

export function rotateCameraVector(
  value: CameraVector3,
  axis: CameraVector3,
  radians: number
): CameraVector3 {
  const cos = Math.cos(radians),
    sin = Math.sin(radians);
  return addCameraVector(
    addCameraVector(
      scaleCameraVector(value, cos),
      scaleCameraVector(crossCameraVector(axis, value), sin)
    ),
    scaleCameraVector(axis, dotCameraVector(axis, value) * (1 - cos))
  );
}
