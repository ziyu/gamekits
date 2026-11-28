import type { PointLike } from "../runtime/types";
import { normalizeCameraState3D } from "./state";
import type {
  CameraPlane3D,
  CameraProjectedPoint3D,
  CameraRay3D,
  CameraState3D,
  CameraVector3
} from "./types";
import {
  addCameraVector,
  cameraFinite,
  cameraVector,
  crossCameraVector,
  dotCameraVector,
  normalizeCameraVector,
  scaleCameraVector,
  subtractCameraVector
} from "./vectors";

function basis(state: CameraState3D) {
  const forward = normalizeCameraVector(
    subtractCameraVector(state.target, state.position),
    "target-position"
  );
  const right = normalizeCameraVector(crossCameraVector(forward, state.up), "view-up basis");
  return { forward, right, up: crossCameraVector(right, forward) };
}

function projectionSize(state: CameraState3D, depth: number) {
  const halfHeight =
    (state.projection.kind === "perspective"
      ? depth * Math.tan((state.projection.fovDegrees * Math.PI) / 360)
      : state.projection.height / 2) / state.zoom;
  return { halfHeight, halfWidth: halfHeight * (state.viewport.width / state.viewport.height) };
}

export function worldToScreen3D(
  state: CameraState3D,
  point: CameraVector3
): CameraProjectedPoint3D | undefined {
  state = normalizeCameraState3D(state);
  const axes = basis(state),
    offset = subtractCameraVector(cameraVector(point, "point"), state.position);
  const depth = cameraFinite(dotCameraVector(offset, axes.forward), "projection.depth");
  if (state.projection.kind === "perspective" && depth <= 1e-12) return undefined;
  const size = projectionSize(state, depth);
  const x = dotCameraVector(offset, axes.right) / size.halfWidth;
  const y = dotCameraVector(offset, axes.up) / size.halfHeight;
  return {
    x: cameraFinite((x + 1) * (state.viewport.width / 2), "projection.x"),
    y: cameraFinite((1 - y) * (state.viewport.height / 2), "projection.y"),
    depth,
    visible:
      depth >= state.projection.near &&
      depth <= state.projection.far &&
      Math.abs(x) <= 1 &&
      Math.abs(y) <= 1
  };
}

export function screenToRay3D(state: CameraState3D, point: PointLike): CameraRay3D {
  state = normalizeCameraState3D(state);
  const axes = basis(state),
    size = projectionSize(state, 1);
  const x = ((cameraFinite(point.x, "screen.x") * 2) / state.viewport.width - 1) * size.halfWidth;
  const y = (1 - (cameraFinite(point.y, "screen.y") * 2) / state.viewport.height) * size.halfHeight;
  const offset = addCameraVector(scaleCameraVector(axes.right, x), scaleCameraVector(axes.up, y));
  if (state.projection.kind === "orthographic") {
    return {
      origin: cameraVector(addCameraVector(state.position, offset), "ray.origin"),
      direction: axes.forward
    };
  }
  return {
    origin: { ...state.position },
    direction: normalizeCameraVector(addCameraVector(axes.forward, offset), "ray")
  };
}

/** Returns no intersection for parallel rays or planes behind the ray origin. */
export function intersectCameraRayPlane3D(
  ray: CameraRay3D,
  plane: CameraPlane3D
): CameraVector3 | undefined {
  const normal = cameraVector(plane.normal, "plane.normal");
  const length = Math.hypot(normal.x, normal.y, normal.z);
  const unitNormal = normalizeCameraVector(normal, "plane.normal");
  const origin = cameraVector(ray.origin, "ray.origin");
  const direction = normalizeCameraVector(
    cameraVector(ray.direction, "ray.direction"),
    "ray.direction"
  );
  const constant = cameraFinite(
    cameraFinite(plane.constant, "plane.constant") / length,
    "plane.normalizedConstant"
  );
  const denominator = dotCameraVector(unitNormal, direction);
  if (Math.abs(denominator) < 1e-12) return undefined;
  const distance = cameraFinite(
    -(dotCameraVector(unitNormal, origin) + constant) / denominator,
    "ray.distance"
  );
  if (distance < 0) return undefined;
  return cameraVector(
    addCameraVector(origin, scaleCameraVector(direction, distance)),
    "ray.intersection"
  );
}

/** A screen pixel in 3D is a ray; an explicit surface is required to select a world point. */
export function screenToWorld3D(
  state: CameraState3D,
  point: PointLike,
  plane: CameraPlane3D
): CameraVector3 | undefined {
  return intersectCameraRayPlane3D(screenToRay3D(state, point), plane);
}
