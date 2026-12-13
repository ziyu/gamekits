import type { PhysicsRotation, PhysicsVector } from "@gamekits/physics-core";
import type { CharacterControllerLabCourseObject } from "./course";

export type CharacterControllerLabCourseObstacle = {
  id: string;
  position: PhysicsVector;
  rotation?: PhysicsRotation | undefined;
  shape: CharacterControllerLabCourseObject["shape"];
};
export const CHARACTER_CAMERA_LOOK_SPEED_X = 0.006;
export const CHARACTER_CAMERA_LOOK_SPEED_Y = 0.006;
export const CHARACTER_CAMERA_ZOOM_SPEED = 0.00145;
export const CHARACTER_CAMERA_MIN_PITCH = -0.35;
export const CHARACTER_CAMERA_MAX_PITCH = 1.4;
export const CHARACTER_CAMERA_MIN_DISTANCE = 3.2;
export const CHARACTER_CAMERA_MAX_DISTANCE = 20;
export const CHARACTER_CAMERA_MIN_GROUND_CLEARANCE = 0.28;
export const CHARACTER_CAMERA_MIN_OCCLUSION_DISTANCE = 1.7;
export const CHARACTER_CAMERA_OCCLUSION_PADDING = 0.38;

export type CharacterControllerLabCameraInput = {
  lookDeltaX: number;
  lookDeltaY: number;
  zoomDelta: number;
};

export type CharacterControllerLabCameraSnapshot = {
  yaw: number;
  pitch: number;
  distance: number;
};

export type Vec3 = { x: number; y: number; z: number };

export type CharacterControllerLabCameraPose = {
  eye: readonly [number, number, number];
  target: readonly [number, number, number];
  state: CharacterControllerLabCameraSnapshot;
  renderedDistance: number;
  occluded: boolean;
};

export type CharacterControllerLabCameraController = {
  applyInput(input: Readonly<CharacterControllerLabCameraInput>): void;
  movement(moveX: number, moveZ: number): { x: number; z: number };
  update(
    target: Readonly<{ x: number; y: number; z?: number | undefined }>,
    deltaMs: number,
    course: readonly CharacterControllerLabCourseObstacle[]
  ): CharacterControllerLabCameraPose;
  snapshot(): CharacterControllerLabCameraSnapshot;
  pose(): CharacterControllerLabCameraPose;
  reset(): void;
};

export function applyCharacterControllerLabCameraInput(
  state: Readonly<CharacterControllerLabCameraSnapshot>,
  input: Readonly<CharacterControllerLabCameraInput>
): CharacterControllerLabCameraSnapshot {
  return {
    yaw: wrapRadians(state.yaw - input.lookDeltaX * CHARACTER_CAMERA_LOOK_SPEED_X),
    pitch: clamp(
      state.pitch - input.lookDeltaY * CHARACTER_CAMERA_LOOK_SPEED_Y,
      CHARACTER_CAMERA_MIN_PITCH,
      CHARACTER_CAMERA_MAX_PITCH
    ),
    distance: clamp(
      state.distance * Math.exp(input.zoomDelta * CHARACTER_CAMERA_ZOOM_SPEED),
      CHARACTER_CAMERA_MIN_DISTANCE,
      CHARACTER_CAMERA_MAX_DISTANCE
    )
  };
}

export function cameraRelativeCharacterMovement(
  moveX: number,
  moveZ: number,
  cameraYaw: number
): { x: number; z: number } {
  const length = Math.hypot(moveX, moveZ);
  if (length <= Number.EPSILON) return { x: 0, z: 0 };
  const scale = length > 1 ? 1 / length : 1;
  const localX = moveX * scale;
  const localZ = moveZ * scale;
  const sine = Math.sin(cameraYaw);
  const cosine = Math.cos(cameraYaw);
  return {
    x: cosine * localX + sine * localZ,
    z: -sine * localX + cosine * localZ
  };
}

function rotateByInverseQuaternion(v: Vec3, q: PhysicsRotation | undefined): Vec3 {
  if (!q || typeof q === "number") return v;
  // Inverse of unit quaternion (x, y, z, w) is (-x, -y, -z, w)
  const qx = -(q.x ?? 0);
  const qy = -(q.y ?? 0);
  const qz = -(q.z ?? 0);
  const qw = "w" in q ? (q.w ?? 1) : 1;
  const tx = 2 * (qy * v.z - qz * v.y);
  const ty = 2 * (qz * v.x - qx * v.z);
  const tz = 2 * (qx * v.y - qy * v.x);
  return {
    x: v.x + qw * tx + (qy * tz - qz * ty),
    y: v.y + qw * ty + (qz * tx - qx * tz),
    z: v.z + qw * tz + (qx * ty - qy * tx)
  };
}

function rayIntersectObb(
  origin: Vec3,
  dir: Vec3,
  maxDistance: number,
  center: Vec3,
  halfExtents: Vec3,
  rotation: PhysicsRotation | undefined
): number | undefined {
  const rel = { x: origin.x - center.x, y: origin.y - center.y, z: origin.z - center.z };
  const lo = rotateByInverseQuaternion(rel, rotation);
  const ld = rotateByInverseQuaternion(dir, rotation);
  let tmin = 0;
  let tmax = maxDistance;
  const axes: Array<[number, number, number]> = [
    [lo.x, ld.x, halfExtents.x],
    [lo.y, ld.y, halfExtents.y],
    [lo.z, ld.z, halfExtents.z]
  ];
  for (const [o, d, h] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < -h || o > h) return undefined;
    } else {
      const inv = 1 / d;
      let t1 = (-h - o) * inv;
      let t2 = (h - o) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return undefined;
    }
  }
  return tmin > 0 && tmin <= maxDistance ? tmin : undefined;
}

function rayIntersectSphere(
  origin: Vec3,
  dir: Vec3,
  maxDistance: number,
  center: Vec3,
  radius: number
): number | undefined {
  const ocx = origin.x - center.x;
  const ocy = origin.y - center.y;
  const ocz = origin.z - center.z;
  const b = ocx * dir.x + ocy * dir.y + ocz * dir.z;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return undefined;
  const t = -b - Math.sqrt(disc);
  return t > 0 && t <= maxDistance ? t : undefined;
}

/**
 * Analytic 3D camera occlusion raycast against all course boxes (OBBs) and spheres.
 * Matches Three.js Raycaster front-face intersection on the same course geometry without requiring Three.
 */
export function characterControllerLabCourseOcclusionDistance(
  origin: Readonly<Vec3>,
  direction: Readonly<Vec3>,
  desiredDistance: number,
  course: readonly CharacterControllerLabCourseObstacle[]
): number {
  if (course.length === 0) return desiredDistance;
  let nearest = desiredDistance;
  let hitAny = false;
  for (const obj of course) {
    const center: Vec3 = {
      x: obj.position.x,
      y: obj.position.y,
      z: obj.position.z ?? 0
    };
    let hit: number | undefined;
    if (obj.shape.type === "sphere") {
      hit = rayIntersectSphere(origin, direction, nearest, center, obj.shape.radius);
    } else {
      hit = rayIntersectObb(
        origin,
        direction,
        nearest,
        center,
        {
          x: obj.shape.width / 2,
          y: obj.shape.height / 2,
          z: (obj.shape.depth ?? obj.shape.width) / 2
        },
        obj.rotation
      );
    }
    if (hit !== undefined && hit < nearest) {
      nearest = hit;
      hitAny = true;
    }
  }
  return hitAny
    ? Math.max(
        CHARACTER_CAMERA_MIN_OCCLUSION_DISTANCE,
        nearest - CHARACTER_CAMERA_OCCLUSION_PADDING
      )
    : desiredDistance;
}

export function createCharacterControllerLabCameraController(): CharacterControllerLabCameraController {
  const state: CharacterControllerLabCameraSnapshot = {
    yaw: 0.72,
    pitch: 0.38,
    distance: 8.4
  };
  let target: Vec3 = { x: 0, y: 1.66, z: 0 };
  let initialized = false;
  let renderedDistance = state.distance;
  let lastPose: CharacterControllerLabCameraPose = {
    eye: [5.1437, 4.7754, 5.8647],
    target: [0, 1.66, 0],
    state: { ...state },
    renderedDistance: state.distance,
    occluded: false
  };

  return {
    applyInput(input) {
      Object.assign(state, applyCharacterControllerLabCameraInput(state, input));
    },
    movement(moveX, moveZ) {
      return cameraRelativeCharacterMovement(moveX, moveZ, state.yaw);
    },
    update(nextTarget, deltaMs, course) {
      const desiredTarget: Vec3 = {
        x: nextTarget.x,
        y: nextTarget.y + 0.82,
        z: nextTarget.z ?? 0
      };
      const dx = desiredTarget.x - target.x;
      const dy = desiredTarget.y - target.y;
      const dz = desiredTarget.z - target.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (!initialized || distSq > 100) {
        target = desiredTarget;
        initialized = true;
      } else {
        const a = exponentialAlpha(deltaMs, 90);
        target = {
          x: target.x + dx * a,
          y: target.y + dy * a,
          z: target.z + dz * a
        };
      }

      const horizontal = Math.cos(state.pitch);
      const direction: Vec3 = {
        x: Math.sin(state.yaw) * horizontal,
        y: Math.sin(state.pitch),
        z: Math.cos(state.yaw) * horizontal
      };
      const collisionDistance = characterControllerLabCourseOcclusionDistance(
        target,
        direction,
        state.distance,
        course
      );
      const occluded = collisionDistance < state.distance - 0.001;
      const distanceAlpha =
        collisionDistance < renderedDistance ? 1 : exponentialAlpha(deltaMs, 180);
      renderedDistance = renderedDistance + (collisionDistance - renderedDistance) * distanceAlpha;

      const eyeX = target.x + direction.x * renderedDistance;
      const eyeY = Math.max(
        target.y + direction.y * renderedDistance,
        CHARACTER_CAMERA_MIN_GROUND_CLEARANCE
      );
      const eyeZ = target.z + direction.z * renderedDistance;

      lastPose = {
        eye: [eyeX, eyeY, eyeZ],
        target: [target.x, target.y, target.z],
        state: { ...state },
        renderedDistance,
        occluded
      };
      return lastPose;
    },
    snapshot() {
      return { ...state };
    },
    pose() {
      return lastPose;
    },
    reset() {
      initialized = false;
      renderedDistance = state.distance;
    }
  };
}

function exponentialAlpha(deltaMs: number, responseMs: number): number {
  return 1 - Math.exp(-Math.max(0, Math.min(80, deltaMs)) / responseMs);
}

function wrapRadians(value: number): number {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
