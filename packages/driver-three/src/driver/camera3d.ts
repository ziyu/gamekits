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
import { OrthographicCamera, PerspectiveCamera, Vector3, type Camera } from "three";
import type { ThreeDriverRuntime } from "./runtime";

const spatialCameras = new WeakSet<Camera>();

/** Internal marker: a legacy native orthographic camera can adopt world-space extents. */
export function isThreeSpatialCamera(camera: Camera): boolean {
  return spatialCameras.has(camera);
}

export type ThreeDriverCamera3DOptions = {
  runtime(): ThreeDriverRuntime;
  /** Optional presentation scheduler; defaults to the runtime's immediate render. */
  requestRender?(): void;
};

/** Three owns native projection objects; camera-core owns the state and picking math. */
export function createThreeDriverCameraAdapter3D(
  options: ThreeDriverCamera3DOptions
): CameraAdapter3D {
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
      const runtime = options.runtime();
      if (!matchesProjection(runtime.camera, next)) {
        if (!runtime.setCamera) {
          throw new GameError(
            "camera.projection_unavailable",
            "The injected Three runtime must support setCamera to change projection",
            { projection: next.projection.kind }
          );
        }
        runtime.setCamera(createThreeCamera3D(next));
      }
      applyThreeCameraState3D(runtime.camera, next);
      state = next;
      if (options.requestRender) options.requestRender();
      else runtime.render();
    },
    getState: () => state && cloneCameraState3D(state),
    worldToScreen: (point) => worldToScreen3D(requireState(), point),
    screenToRay: (point) => screenToRay3D(requireState(), point),
    screenToWorld: (point, plane) => screenToWorld3D(requireState(), point, plane)
  };
}

function matchesProjection(camera: Camera, state: CameraState3D): boolean {
  return state.projection.kind === "perspective"
    ? (camera as PerspectiveCamera).isPerspectiveCamera === true
    : (camera as OrthographicCamera).isOrthographicCamera === true;
}

/** Internal bridge used when the driver creates or switches its native camera. */
export function createThreeCamera3D(
  candidate: CameraState3D
): PerspectiveCamera | OrthographicCamera {
  const state = normalizeCameraState3D(candidate);
  const camera =
    state.projection.kind === "perspective" ? new PerspectiveCamera() : new OrthographicCamera();
  applyThreeCameraState3D(camera, state);
  return camera;
}

export function applyThreeCameraState3D(camera: Camera, state: CameraState3D): void {
  const position = new Vector3(state.position.x, state.position.y, state.position.z);
  if (camera.parent) {
    camera.parent.updateWorldMatrix(true, false);
    assertCameraParentTransform(camera);
    camera.parent.worldToLocal(position);
  }
  if (![position.x, position.y, position.z].every(Number.isFinite)) {
    throw new GameError(
      "camera.invalid_transform",
      "Camera parent transform cannot represent the requested world position"
    );
  }
  camera.position.copy(position);
  camera.up.set(state.up.x, state.up.y, state.up.z);
  camera.lookAt(state.target.x, state.target.y, state.target.z);
  if (state.projection.kind === "perspective") {
    const perspective = camera as PerspectiveCamera;
    perspective.fov = state.projection.fovDegrees;
    perspective.aspect = state.viewport.width / state.viewport.height;
    perspective.near = state.projection.near;
    perspective.far = state.projection.far;
    perspective.zoom = state.zoom;
    perspective.updateProjectionMatrix();
  } else {
    const orthographic = camera as OrthographicCamera;
    const halfHeight = state.projection.height / 2;
    const halfWidth = (halfHeight * state.viewport.width) / state.viewport.height;
    orthographic.left = -halfWidth;
    orthographic.right = halfWidth;
    orthographic.top = halfHeight;
    orthographic.bottom = -halfHeight;
    orthographic.near = state.projection.near;
    orthographic.far = state.projection.far;
    orthographic.zoom = state.zoom;
    orthographic.updateProjectionMatrix();
  }
  camera.updateWorldMatrix(true, false);
  spatialCameras.add(camera);
}

function assertCameraParentTransform(camera: Camera): void {
  const elements = camera.parent!.matrixWorld.elements;
  const x = new Vector3(elements[0], elements[1], elements[2]);
  const y = new Vector3(elements[4], elements[5], elements[6]);
  const z = new Vector3(elements[8], elements[9], elements[10]);
  const deviations = [
    x.lengthSq() - 1,
    y.lengthSq() - 1,
    z.lengthSq() - 1,
    x.dot(y),
    x.dot(z),
    y.dot(z),
    x.clone().cross(y).dot(z) - 1
  ];
  if (deviations.some((value) => !Number.isFinite(value) || Math.abs(value) > 1e-8)) {
    throw new GameError(
      "camera.unsupported_parent_transform",
      "Spatial camera parents must use rotation and translation without scale or shear"
    );
  }
}
