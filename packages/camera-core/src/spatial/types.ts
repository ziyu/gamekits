import type { CameraMode, CameraViewport, PointLike } from "../runtime/types";

export type CameraVector3 = { x: number; y: number; z: number };

export type CameraProjection3D =
  | { kind: "perspective"; fovDegrees: number; near: number; far: number }
  | { kind: "orthographic"; height: number; near: number; far: number };

/** Renderer-independent world coordinates. Screen coordinates are viewport-local pixels. */
export type CameraState3D = {
  mode: CameraMode;
  position: CameraVector3;
  target: CameraVector3;
  up: CameraVector3;
  projection: CameraProjection3D;
  viewport: CameraViewport;
  zoom: number;
  targetEntity?: string | number;
};

export type CameraRay3D = { origin: CameraVector3; direction: CameraVector3 };

/** Plane equation: dot(normal, point) + constant = 0. */
export type CameraPlane3D = { normal: CameraVector3; constant: number };

export type CameraProjectedPoint3D = PointLike & {
  /** Distance along the camera's forward axis, in world units. */
  depth: number;
  visible: boolean;
};

export type CreateCameraController3DOptions = {
  viewport: CameraViewport;
  state?: Partial<CameraState3D>;
};

export type CameraController3D = {
  getState(): CameraState3D;
  setState(patch: Partial<CameraState3D>): void;
  /** Translate position and target together in world units; stops following. */
  pan(offset: CameraVector3): void;
  /** Radians. Positive yaw orbits around up; positive pitch raises the camera. */
  orbit(yawRadians: number, pitchRadians: number): void;
  /** Positive multiplier of distance from the target. */
  dolly(factor: number): void;
  /** Positive multiplier of the projection zoom. */
  zoom(factor: number): void;
  follow(entity: string | number): void;
  stopFollow(): void;
  /** Move the target and preserve the current camera offset. */
  track(target: CameraVector3): void;
  worldToScreen(point: CameraVector3): CameraProjectedPoint3D | undefined;
  screenToRay(point: PointLike): CameraRay3D;
  screenToWorld(point: PointLike, plane: CameraPlane3D): CameraVector3 | undefined;
};

/** The driver applies core-owned state; it does not own an independent controller. */
export type CameraAdapter3D = {
  applyCameraState(state: CameraState3D): void;
  getState(): CameraState3D | undefined;
  worldToScreen(point: CameraVector3): CameraProjectedPoint3D | undefined;
  screenToRay(point: PointLike): CameraRay3D;
  screenToWorld(point: PointLike, plane: CameraPlane3D): CameraVector3 | undefined;
};
