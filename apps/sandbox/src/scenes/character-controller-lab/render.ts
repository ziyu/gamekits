import { worldToScreen3D, type CameraState3D } from "@gamekits/camera-core";
import type { WgpuGameDriver } from "@gamekits/driver-wgpu";
import type { PhysicsRotation } from "@gamekits/physics-core";
import {
  characterControllerLabCourseOcclusionDistance,
  type createCharacterControllerLabCameraController,
  type CharacterControllerLabCourseObstacle
} from "./camera-math";
import type { CharacterControllerLabCourseObjectRole } from "./course";
import type { CharacterControllerLabSnapshot } from "./runtime";
import type { CharacterControllerLabUiState } from "./session-types";
import {
  CHARACTER_LAB_HEAD_RADIUS,
  CHARACTER_LAB_LABEL_SIZE,
  CHARACTER_LAB_TORSO,
  characterLabLabelHeight
} from "./presentation";
const ROLE_COLORS: Record<CharacterControllerLabCourseObjectRole, string> = {
  floor: "#26342e",
  wall: "#65776d",
  slope: "#62dcae",
  step: "#f3c95b",
  ledge: "#ff755f",
  platform: "#4ca8ff",
  bumper: "#b7ed62",
  ceiling: "#a987ff",
  beam: "#f1e2a2",
  crate: "#c9874b",
  hazard: "#ff564a"
};

const ROLE_EMISSIVE: Record<CharacterControllerLabCourseObjectRole, number> = {
  floor: 0.02,
  wall: 0.04,
  slope: 0.14,
  step: 0.12,
  ledge: 0.14,
  platform: 0.24,
  bumper: 0.18,
  ceiling: 0.14,
  beam: 0.1,
  crate: 0.08,
  hazard: 0.34
};

function modeColor(mode: string): [number, number, number, number] {
  if (mode === "staggered") return [1.0, 0.302, 0.427, 1.0];
  if (mode === "diving") return [1.0, 0.482, 0.161, 1.0];
  if (mode === "recovering") return [0.486, 0.42, 1.0, 1.0];
  if (mode === "airborne") return [0.298, 0.659, 1.0, 1.0];
  return [0.953, 0.788, 0.357, 1.0];
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Converts a physics rotation (quaternion `{x,y,z,w}` or Euler `{x,y,z}`) into
 * the intrinsic XYZ / extrinsic ZYX Euler angles expected by `shader3d.wgsl` (`rz * ry * rx`).
 */
function toWgpuEuler(rotation: PhysicsRotation | undefined): { x: number; y: number; z: number } {
  if (rotation === undefined) return { x: 0, y: 0, z: 0 };
  if (typeof rotation === "number") return { x: 0, y: 0, z: rotation };
  if ("w" in rotation && typeof rotation.w === "number") {
    const qx = rotation.x;
    const qy = rotation.y;
    const qz = rotation.z;
    const qw = rotation.w;
    const sinp = clamp(2 * (qw * qy - qx * qz), -1, 1);
    const y = Math.asin(sinp);
    const x = Math.atan2(2 * (qy * qz + qw * qx), 1 - 2 * (qx * qx + qy * qy));
    const z = Math.atan2(2 * (qx * qy + qw * qz), 1 - 2 * (qy * qy + qz * qz));
    return { x, y, z };
  }
  return { x: rotation.x, y: rotation.y, z: rotation.z ?? 0 };
}

function toObstacles(
  snapshot: CharacterControllerLabSnapshot
): CharacterControllerLabCourseObstacle[] {
  return snapshot.course.map((obj) => ({
    id: obj.id,
    position: obj.position,
    rotation: obj.rotation,
    shape: obj.shape
  }));
}

export function createCharacterRenderer(
  cameraController: ReturnType<typeof createCharacterControllerLabCameraController>
) {
  let renderCamera: CameraState3D | undefined;
  const courseRenderIds = new Map<string, string>();
  const avatarPartIds: {
    torso?: string;
    head?: string;
    visor?: string;
    pack?: string;
    dir?: string;
    footL?: string;
    footR?: string;
    probe?: string;
  } = {};

  const ensureAvatarMeshes = (driver: WgpuGameDriver) => {
    if (avatarPartIds.torso) return;
    const renderer = driver.adapters().renderer;
    avatarPartIds.torso = renderer.createObject({
      id: "cc.runner.torso",
      type: "capsule",
      transform: {
        position: { x: 0, y: 0.84, z: 0 },
        scale: {
          x: 2 * CHARACTER_LAB_TORSO.radius,
          y: 2 * CHARACTER_LAB_TORSO.radius + CHARACTER_LAB_TORSO.cylinderHeight,
          z: 2 * CHARACTER_LAB_TORSO.radius
        }
      },
      props: { color: "#f3c95b", emissive: 0.16 }
    });
    avatarPartIds.head = renderer.createObject({
      id: "cc.runner.head",
      type: "sphere",
      transform: {
        position: { x: 0, y: 1.54, z: 0 },
        scale: {
          x: 2 * CHARACTER_LAB_HEAD_RADIUS,
          y: 2 * CHARACTER_LAB_HEAD_RADIUS,
          z: 2 * CHARACTER_LAB_HEAD_RADIUS
        }
      },
      props: { color: "#f3c95b", emissive: 0.16 }
    });
    avatarPartIds.visor = renderer.createObject({
      id: "cc.runner.visor",
      type: "cube",
      transform: { position: { x: 0, y: 1.56, z: 0.26 }, scale: { x: 0.34, y: 0.13, z: 0.1 } },
      props: { color: "#1c5b78", emissive: 0.55 }
    });
    avatarPartIds.pack = renderer.createObject({
      id: "cc.runner.pack",
      type: "cube",
      transform: { position: { x: 0, y: 1.04, z: -0.32 }, scale: { x: 0.42, y: 0.48, z: 0.22 } },
      props: { color: "#1d2924", emissive: 0.04 }
    });
    avatarPartIds.dir = renderer.createObject({
      id: "cc.runner.dir",
      type: "cube",
      transform: { position: { x: 0, y: 1.02, z: 0.56 }, scale: { x: 0.18, y: 0.14, z: 0.34 } },
      props: { color: "#ff755f", emissive: 0.28 }
    });
    avatarPartIds.footL = renderer.createObject({
      id: "cc.runner.footL",
      type: "cube",
      transform: { position: { x: -0.2, y: 0.16, z: 0 }, scale: { x: 0.24, y: 0.22, z: 0.38 } },
      props: { color: "#1d2924", emissive: 0.04 }
    });
    avatarPartIds.footR = renderer.createObject({
      id: "cc.runner.footR",
      type: "cube",
      transform: { position: { x: 0.2, y: 0.16, z: 0 }, scale: { x: 0.24, y: 0.22, z: 0.38 } },
      props: { color: "#1d2924", emissive: 0.04 }
    });
    avatarPartIds.probe = renderer.createObject({
      id: "cc.runner.probe",
      type: "plane",
      transform: { position: { x: 0, y: 0.03, z: 0 }, scale: { x: 0.92, y: 0.04, z: 0.92 } },
      props: { color: "#62dcae", emissive: 0.48 }
    });
  };

  const renderSnapshot = (
    driver: WgpuGameDriver,
    snap: CharacterControllerLabSnapshot,
    deltaMs: number,
    viewWidth: number,
    viewHeight: number
  ) => {
    const renderer = driver.adapters().renderer;
    const native = renderer.native();

    for (const obj of snap.course) {
      const existingId = courseRenderIds.get(obj.id);
      if (!existingId) {
        const shape = obj.shape;
        const isSphere = shape.type === "sphere";
        const scale =
          shape.type === "sphere"
            ? { x: shape.radius * 2, y: shape.radius * 2, z: shape.radius * 2 }
            : { x: shape.width, y: shape.height, z: shape.depth ?? 1 };
        const createdId = renderer.createObject({
          id: `cc.course.${obj.id}`,
          type: isSphere ? "sphere" : "cube",
          transform: {
            position: { x: obj.position.x, y: obj.position.y, z: obj.position.z ?? 0 },
            rotation: toWgpuEuler(obj.rotation),
            scale
          },
          props: {
            color: ROLE_COLORS[obj.role],
            emissive: ROLE_EMISSIVE[obj.role]
          }
        });
        courseRenderIds.set(obj.id, createdId);
      } else {
        native.applyObjectState(existingId, {
          position: { x: obj.position.x, y: obj.position.y, z: obj.position.z ?? 0 },
          rotation: toWgpuEuler(obj.rotation)
        });
      }
    }

    ensureAvatarMeshes(driver);

    const bx = snap.body.position.x;
    const by = snap.body.position.y;
    const bz = snap.body.position.z ?? 0;
    const yaw = snap.motor.facingYaw;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const speed = Math.hypot(snap.body.linearVelocity.x, snap.body.linearVelocity.z ?? 0);
    const stride = snap.motor.grounded
      ? Math.sin(snap.elapsedMs / 90) * Math.min(0.24, speed * 0.045)
      : 0;
    const bodyHex = modeColor(snap.motor.mode);
    const bodyPitch =
      snap.motor.mode === "diving" ? 0.52 : snap.motor.mode === "staggered" ? -0.25 : 0;

    const placeLocal = (lx: number, ly: number, lz: number) => ({
      x: bx + cosY * lx + sinY * lz,
      y: by + ly,
      z: bz - sinY * lx + cosY * lz
    });

    if (avatarPartIds.torso) {
      native.applyObjectState(avatarPartIds.torso, {
        position: placeLocal(0, 0.02, 0),
        rotation: { x: bodyPitch, y: yaw, z: 0 },
        color: bodyHex
      });
    }
    if (avatarPartIds.head) {
      native.applyObjectState(avatarPartIds.head, {
        position: placeLocal(0, 0.7, bodyPitch * 0.25),
        rotation: { x: bodyPitch * 0.5, y: yaw, z: 0 },
        color: bodyHex
      });
    }
    if (avatarPartIds.visor) {
      native.applyObjectState(avatarPartIds.visor, {
        position: placeLocal(0, 0.72, 0.25 + bodyPitch * 0.2),
        rotation: { x: bodyPitch * 0.5, y: yaw, z: 0 }
      });
    }
    if (avatarPartIds.pack) {
      native.applyObjectState(avatarPartIds.pack, {
        position: placeLocal(0, 0.2, -0.32),
        rotation: { x: bodyPitch, y: yaw, z: 0 }
      });
    }
    if (avatarPartIds.dir) {
      native.applyObjectState(avatarPartIds.dir, {
        position: placeLocal(0, 0.18, 0.56),
        rotation: { x: 0, y: yaw, z: 0 }
      });
    }
    if (avatarPartIds.footL) {
      native.applyObjectState(avatarPartIds.footL, {
        position: placeLocal(-0.2, -0.68, -0.04 + stride),
        rotation: { x: 0, y: yaw, z: 0 }
      });
    }
    if (avatarPartIds.footR) {
      native.applyObjectState(avatarPartIds.footR, {
        position: placeLocal(0.2, -0.68, -0.04 - stride),
        rotation: { x: 0, y: yaw, z: 0 }
      });
    }
    if (avatarPartIds.probe) {
      const pulse = snap.motor.grounded ? 0.92 + Math.sin(snap.elapsedMs / 100) * 0.08 : 0.01;
      native.applyObjectState(avatarPartIds.probe, {
        position: { x: bx, y: by - 0.82, z: bz },
        scale: { x: pulse, y: 0.04, z: pulse },
        visible: snap.motor.grounded
      });
    }

    const pose = cameraController.update(snap.body.position, deltaMs, toObstacles(snap));
    renderCamera = {
      mode: "free",
      position: { x: pose.eye[0], y: pose.eye[1], z: pose.eye[2] },
      target: { x: pose.target[0], y: pose.target[1], z: pose.target[2] },
      up: { x: 0, y: 1, z: 0 },
      projection: { kind: "perspective", fovDegrees: 46, near: 0.1, far: 180 },
      zoom: 1,
      viewport: { width: viewWidth, height: viewHeight }
    };
    driver.adapters().camera3D.applyCameraState(renderCamera);
    native.flush();
  };

  const readLabels = (
    snap: CharacterControllerLabSnapshot
  ): CharacterControllerLabUiState["labels"] => {
    const camera = renderCamera;
    if (!camera) return [];
    const obstacles = toObstacles(snap);
    const labels = [];
    for (const object of snap.course) {
      if (
        !object.showLabel ||
        Math.hypot(
          object.position.x - snap.body.position.x,
          (object.position.z ?? 0) - (snap.body.position.z ?? 0)
        ) <= 7.2
      )
        continue;
      const anchor = {
        x: object.position.x,
        y: object.position.y + characterLabLabelHeight(object.role),
        z: object.position.z ?? 0
      };
      const projected = worldToScreen3D(camera, anchor);
      if (!projected?.visible) continue;
      const dx = anchor.x - camera.position.x;
      const dy = anchor.y - camera.position.y;
      const dz = anchor.z - camera.position.z;
      const distance = Math.hypot(dx, dy, dz);
      const sight = { x: dx / distance, y: dy / distance, z: dz / distance };
      if (
        characterControllerLabCourseOcclusionDistance(camera.position, sight, distance, obstacles) <
        distance
      )
        continue;
      const pixels =
        camera.viewport.height / (2 * projected.depth * Math.tan((46 * Math.PI) / 360));
      const width = Math.round(pixels * CHARACTER_LAB_LABEL_SIZE.width);
      const height = Math.round(pixels * CHARACTER_LAB_LABEL_SIZE.height);
      if (height < 10) continue;
      labels.push({
        id: object.id,
        text: object.label.toUpperCase(),
        color: ROLE_COLORS[object.role],
        left: Math.round(projected.x - width / 2),
        top: Math.round(projected.y - height / 2),
        width,
        size: Math.max(7, Math.round(height * 0.48))
      });
    }
    return labels;
  };
  return { renderSnapshot, readLabels, clear: () => courseRenderIds.clear() };
}
