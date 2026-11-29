import { GameError } from "@gamekits/core";
import { screenToRay3D, screenToWorld3D, worldToScreen3D } from "./projection";
import { cloneCameraState3D, normalizeCameraState3D } from "./state";
import type { CameraController3D, CameraState3D, CreateCameraController3DOptions } from "./types";
import {
  addCameraVector,
  cameraFinite,
  cameraVector,
  crossCameraVector,
  dotCameraVector,
  normalizeCameraVector,
  rotateCameraVector,
  scaleCameraVector,
  subtractCameraVector
} from "./vectors";

export function createCameraController3D(
  options: CreateCameraController3DOptions
): CameraController3D {
  let state = normalizeCameraState3D({
    mode: "free",
    position: { x: 0, y: 5, z: 10 },
    target: { x: 0, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
    projection: { kind: "perspective", fovDegrees: 50, near: 0.1, far: 10000 },
    viewport: options.viewport,
    zoom: 1,
    ...options.state
  });
  const commit = (patch: Partial<CameraState3D>) => {
    state = normalizeCameraState3D({ ...state, ...patch });
  };
  const positive = (value: number, field: string) => {
    if (cameraFinite(value, field) <= 0)
      throw new GameError("camera.invalid_input", "Camera scale must be positive", {
        field,
        value
      });
    return value;
  };
  const stopFollow = () => {
    const { targetEntity: _entity, ...next } = state;
    state = { ...next, mode: "free" };
  };
  return {
    getState: () => cloneCameraState3D(state),
    setState: commit,
    pan(offset) {
      const translation = cameraVector(offset, "pan");
      commit({
        position: addCameraVector(state.position, translation),
        target: addCameraVector(state.target, translation)
      });
      stopFollow();
    },
    orbit(yawRadians, pitchRadians) {
      cameraFinite(yawRadians, "yawRadians");
      cameraFinite(pitchRadians, "pitchRadians");
      let offset = rotateCameraVector(
        subtractCameraVector(state.position, state.target),
        state.up,
        yawRadians
      );
      const unit = normalizeCameraVector(offset, "orbit offset");
      const polar = Math.acos(Math.max(-1, Math.min(1, dotCameraVector(unit, state.up))));
      const nextPolar = Math.max(1e-4, Math.min(Math.PI - 1e-4, polar - pitchRadians));
      const right = normalizeCameraVector(
        crossCameraVector(scaleCameraVector(unit, -1), state.up),
        "orbit right"
      );
      offset = rotateCameraVector(offset, right, nextPolar - polar);
      commit({ position: addCameraVector(state.target, offset) });
    },
    dolly(factor) {
      commit({
        position: addCameraVector(
          state.target,
          scaleCameraVector(
            subtractCameraVector(state.position, state.target),
            positive(factor, "dolly.factor")
          )
        )
      });
    },
    zoom(factor) {
      commit({ zoom: state.zoom * positive(factor, "zoom.factor") });
    },
    follow(entity) {
      commit({ mode: "follow", targetEntity: entity });
    },
    stopFollow,
    track(target) {
      const nextTarget = cameraVector(target, "target");
      commit({
        target: nextTarget,
        position: addCameraVector(state.position, subtractCameraVector(nextTarget, state.target))
      });
    },
    worldToScreen: (point) => worldToScreen3D(state, point),
    screenToRay: (point) => screenToRay3D(state, point),
    screenToWorld: (point, plane) => screenToWorld3D(state, point, plane)
  };
}
