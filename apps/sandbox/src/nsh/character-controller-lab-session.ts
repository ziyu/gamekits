import { createAppHost, type AppHost } from "@gamekits/app-host";
import { worldToScreen3D, type CameraState3D } from "@gamekits/camera-core";
import type { DevToolsRuntime } from "@gamekits/devtools";
import {
  createNshWgpuHostBridge,
  createWgpuDriver,
  type NshWgpuViewportApi,
  type WgpuGameDriver,
  type WgpuRendererStatus
} from "@gamekits/driver-wgpu";
import { createInputRouter, type NormalizedInputEvent } from "@gamekits/input-core";
import type { PhysicsRotation } from "@gamekits/physics-core";
import type { UiRuntime } from "@gamekits/ui-core";
import { createNshInputSource, type NshInputSource } from "@gamekits/nsh-ui/input";
import { loadPhysics, type SurveyPhysics } from "@gamekits/nsh-profile/physics";
import {
  characterControllerLabCourseOcclusionDistance,
  createCharacterControllerLabCameraController,
  type CharacterControllerLabCameraInput,
  type CharacterControllerLabCameraPose,
  type CharacterControllerLabCourseObstacle
} from "../scenes/character-controller-lab/camera-math";
import type {
  CharacterControllerLabCourseObjectRole,
  CharacterControllerLabStationId
} from "../scenes/character-controller-lab/course";
import { characterControllerLabIntent } from "../scenes/character-controller-lab/motor";
import {
  CHARACTER_LAB_HEAD_RADIUS,
  CHARACTER_LAB_LABEL_SIZE,
  CHARACTER_LAB_TORSO,
  characterLabLabelHeight
} from "../scenes/character-controller-lab/presentation";
import {
  createCharacterControllerLab,
  type CharacterControllerLabController,
  type CharacterControllerLabSnapshot
} from "../scenes/character-controller-lab/runtime";

export const CHARACTER_CONTROLLER_LAB_STATIONS: ReadonlyArray<{
  readonly id: CharacterControllerLabStationId;
  readonly index: string;
  readonly title: string;
  readonly detail: string;
}> = [
  {
    id: "acceleration",
    index: "01",
    title: "Free Run",
    detail: "Camera-relative acceleration plaza"
  },
  {
    id: "slope-step",
    index: "02",
    title: "Slope Park",
    detail: "Walkable ramp and bounded stair"
  },
  {
    id: "coyote-gap",
    index: "03",
    title: "Gap Deck",
    detail: "Coyote jump and low ceiling"
  },
  {
    id: "platform",
    index: "04",
    title: "Motion Yard",
    detail: "Traverse, lift and rotating sweeper"
  },
  {
    id: "impact",
    index: "05",
    title: "Physics Pit",
    detail: "Dynamic props, dive and stagger"
  }
];

export type CharacterControllerLabUiState = {
  loading: boolean;
  loadingDetail: string;
  physicsImpl: string;
  paused: boolean;
  tick: number;
  mode: string;
  grounded: boolean;
  groundLabel: string;
  speedMs: number;
  queryCount: number;
  slopeLabel: string;
  facingDeg: number;
  timers: {
    coyoteMs: number;
    jumpBufferMs: number;
    diveMs: number;
    recoveryMs: number;
    staggerMs: number;
  };
  cameraPose: CharacterControllerLabCameraPose;
  contactsCount: number;
  courseCount: number;
  activeStation: CharacterControllerLabStationId;
  inputScope: string;
  gpuFormat: string;
  labels: readonly {
    id: string;
    text: string;
    color: string;
    left: number;
    top: number;
    width: number;
    size: number;
  }[];
  stateSignature: string;
  diagnosticsJson: string;
  traceLines: Array<{
    tick: number;
    code: string;
    label: string;
  }>;
};

export type CharacterControllerLabParityState = {
  tick: number;
  mode: string;
  grounded: boolean;
  groundBodyId: string | null;
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  speedMs: number;
  facingYaw: number;
  queryCount: number;
  slopeDeg: number | null;
  timers: {
    coyoteMs: number;
    jumpBufferMs: number;
    diveMs: number;
    recoveryMs: number;
    staggerMs: number;
  };
  contacts: number;
  courseCount: number;
  stateSignature: string;
  camera: {
    yaw: number;
    pitch: number;
    distance: number;
    renderedDistance: number;
    occluded: boolean;
    eye: readonly [number, number, number];
    target: readonly [number, number, number];
  };
  physicsImpl: string;
  traceCount: number;
};

export type CharacterControllerLabViewportHandle = {
  readonly host: AppHost;
  readonly uiRuntime: UiRuntime;
  readonly inputSink: NshInputSource["sink"];
  readonly logicalSize: { width: number; height: number };
  open(): number;
  present(slot: number): void;
  close(slot: number): void;
  focus(scope: "none" | "game"): void;
  key(key: string, down: boolean): void;
  pick(x: number, y: number): void;
  resize(width: number, height: number): void;
  subscribeStatus(slot: number, listener: (status: WgpuRendererStatus) => void): () => void;
};

export type CharacterControllerLabSession = {
  readonly viewport: CharacterControllerLabViewportHandle;
  readonly host: AppHost;
  ready(): Promise<void>;
  state(): CharacterControllerLabUiState;
  inspect(): CharacterControllerLabParityState;
  setPaused(paused: boolean): void;
  singleStep(): void;
  queueStagger(durationMs?: number): void;
  applyExternalImpulse(): void;
  moveToStation(stationId: CharacterControllerLabStationId): void;
  reset(): void;
  applyCameraInput(input: Readonly<CharacterControllerLabCameraInput>): void;
  setKeys(keys: {
    forward?: boolean;
    backward?: boolean;
    left?: boolean;
    right?: boolean;
    jump?: boolean;
    dive?: boolean;
  }): void;
  advanceFixedTicks(count: number): CharacterControllerLabParityState;
  dispose(): Promise<void>;
};

const GROUPS = {
  runner: 0b0001,
  course: 0b0010,
  dynamic: 0b0100
} as const;

const FIXED_TICK_MS = 1000 / 60;
const LOGICAL_SIZE = { width: 1180, height: 760 } as const;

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

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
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

export function createCharacterControllerLabSession(options: {
  viewportApi: NshWgpuViewportApi & { liveCount(): number };
  subscribeStatus: (slot: number, listener: (status: WgpuRendererStatus) => void) => () => void;
  uiRuntime: UiRuntime;
  devtools: DevToolsRuntime;
  generation: number;
  onChange: () => void;
  onLifecycleEvent: (kind: "boot" | "start" | "stop" | "dispose", detail: string) => void;
  onFrameSample: (deltaMs: number) => void;
  onFormatChange: (format: string) => void;
}): CharacterControllerLabSession {
  const inputRouter = createInputRouter();
  const cameraController = createCharacterControllerLabCameraController();

  let physics: SurveyPhysics | undefined;
  let lab: CharacterControllerLabController | undefined;
  let snapshot: CharacterControllerLabSnapshot | undefined;
  let driver: WgpuGameDriver | undefined;
  let slotId = 0;
  let viewWidth: number = LOGICAL_SIZE.width;
  let viewHeight: number = LOGICAL_SIZE.height;
  let renderCamera: CameraState3D | undefined;
  let booted = false;
  let disposed = false;
  let loading = true;
  let loadingDetail = "Initializing Rapier3D physics & proving park";
  let physicsImpl = "loading";
  let activeStation: CharacterControllerLabStationId = "acceleration";
  let inputScope = "game";
  let gpuFormat = "pending";
  let sequence = 0;
  let dragging = false;
  let prevJumpHeld = false;
  let prevDiveHeld = false;
  let lastUiNotifyTick = -1;
  let resolveReady: (() => void) | undefined;
  const readyPromise = new Promise<void>((res) => {
    resolveReady = res;
  });

  const heldKeys = new Set<string>();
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

  const computeInputAxes = () => {
    const forward =
      (heldKeys.has("w") || heldKeys.has("up") ? 1 : 0) -
      (heldKeys.has("s") || heldKeys.has("down") ? 1 : 0);
    const right =
      (heldKeys.has("d") || heldKeys.has("right") ? 1 : 0) -
      (heldKeys.has("a") || heldKeys.has("left") ? 1 : 0);
    const jumpHeld = heldKeys.has("space") || heldKeys.has(" ");
    const diveHeld =
      heldKeys.has("shift") || heldKeys.has("shiftleft") || heldKeys.has("shiftright");
    const jumpPressed = jumpHeld && !prevJumpHeld;
    const divePressed = diveHeld && !prevDiveHeld;
    prevJumpHeld = jumpHeld;
    prevDiveHeld = diveHeld;
    return {
      moveX: right,
      moveZ: -forward,
      jumpPressed,
      jumpHeld,
      divePressed
    };
  };

  const syncIntentToLab = () => {
    if (!lab) return;
    const axes = computeInputAxes();
    const worldMove = cameraController.movement(axes.moveX, axes.moveZ);
    sequence += 1;
    lab.setIntent(
      characterControllerLabIntent({
        sequence,
        moveX: worldMove.x,
        moveZ: worldMove.z,
        jumpPressed: axes.jumpPressed,
        jumpHeld: axes.jumpHeld,
        divePressed: axes.divePressed
      })
    );
  };

  const ensureAvatarMeshes = () => {
    if (!driver || avatarPartIds.torso) return;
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

  const renderSnapshot = (snap: CharacterControllerLabSnapshot, deltaMs: number) => {
    if (!driver) return;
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

    ensureAvatarMeshes();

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

  const commit = (next: CharacterControllerLabSnapshot, deltaMs = FIXED_TICK_MS) => {
    snapshot = next;
    renderSnapshot(next, deltaMs);
    options.onChange();
  };

  const devToolsDisposers: Array<() => void> = [];

  const unregisterDevToolsSources = () => {
    while (devToolsDisposers.length > 0) {
      devToolsDisposers.pop()?.();
    }
  };

  const registerDevToolsSources = () => {
    unregisterDevToolsSources();
    devToolsDisposers.push(
      options.devtools.registerDataSource({
        id: "character-controller-lab",
        label: "Character Controller Lab",
        kind: "runtime",
        snapshot: () => (snapshot ? inspect() : { status: "loading" })
      }),
      options.devtools.registerDataSource({
        id: "character-controller-lab.camera",
        label: "Character Camera (3D + Occlusion)",
        kind: "camera",
        snapshot: () => cameraController.pose()
      })
    );
  };

  const inputSource = createNshInputSource({
    scope: "game",
    viewportTransform: {
      viewWidth: LOGICAL_SIZE.width,
      viewHeight: LOGICAL_SIZE.height,
      logicalWidth: LOGICAL_SIZE.width,
      logicalHeight: LOGICAL_SIZE.height
    },
    onInput(event: NormalizedInputEvent) {
      inputRouter.handle(event);
      if (event.device === "mouse") {
        if (event.phase === "pressed") {
          dragging = true;
        } else if (event.phase === "released" || event.phase === "cancelled") {
          dragging = false;
        } else if (event.phase === "moved" && dragging) {
          cameraController.applyInput({
            lookDeltaX: event.dx ?? 0,
            lookDeltaY: event.dy ?? 0,
            zoomDelta: 0
          });
          if (snapshot) renderSnapshot(snapshot, FIXED_TICK_MS);
        } else if (event.phase === "scrolled" && event.wheelDelta) {
          cameraController.applyInput({
            lookDeltaX: 0,
            lookDeltaY: 0,
            zoomDelta: event.wheelDelta
          });
          if (snapshot) renderSnapshot(snapshot, FIXED_TICK_MS);
          options.onChange();
        }
      }
    }
  });

  const host = createAppHost({
    id: "sandbox.character-controller-lab",
    services: [
      {
        key: { id: "sandbox.character-controller-lab.session" },
        service: { sceneId: "character-controller-lab" },
        lifecycle: {
          id: "sandbox.character-controller-lab.session",
          async boot() {
            if (booted) return;
            booted = true;
            options.onLifecycleEvent(
              "boot",
              `#${options.generation} character-controller-lab:boot`
            );
            registerDevToolsSources();
            loading = true;
            loadingDetail = "Loading Rapier3D physics backend";
            options.onChange();

            const bridge = createNshWgpuHostBridge(options.viewportApi, slotId);
            driver = createWgpuDriver({ id: "wgpu.character-controller-lab", bridge });
            await driver.boot({ width: viewWidth, height: viewHeight });

            driver
              .adapters()
              .renderer.native()
              .setLighting({
                clear: [0.663, 0.843, 0.816, 1.0],
                keyDirection: [0.48, 0.72, 0.5, 0],
                fillDirection: [-0.55, 0.35, -0.45, 0],
                keyColor: [1.0, 0.97, 0.9, 2.2],
                fillColor: [0.62, 0.86, 0.82, 0.95],
                sky: [0.85, 0.94, 0.92, 1.0],
                ground: [0.22, 0.3, 0.25, 1.0],
                fog: [0.663, 0.843, 0.816, 1.0],
                fogRange: [45, 110, 0, 0]
              });

            physics = await loadPhysics(GROUPS);
            physicsImpl = physics.implementation;
            if (disposed) {
              resolveReady?.();
              return;
            }
            lab = createCharacterControllerLab(
              physics.three as Parameters<typeof createCharacterControllerLab>[0]
            );
            snapshot = lab.snapshot();
            loading = false;
            loadingDetail = `Rapier3D (${physicsImpl}) ready`;
            inputSource.start();
            renderSnapshot(snapshot, FIXED_TICK_MS);
            resolveReady?.();
            options.onChange();
          },
          start() {
            options.onLifecycleEvent(
              "start",
              `#${options.generation} character-controller-lab:start`
            );
            driver?.start?.();
            options.onChange();
          },
          tick(_ctx: unknown, frame: { delta: number }) {
            if (!lab || !snapshot || snapshot.paused || loading) return;
            const deltaMs = frame.delta > 0 ? Math.min(frame.delta, 50) : FIXED_TICK_MS;
            const fh = options.devtools.startProfilerFrame({
              deltaMs,
              source: "sandbox.character-controller-lab",
              tick: snapshot.tick + 1
            });
            options.onFrameSample(deltaMs);
            syncIntentToLab();
            snapshot = lab.advance(deltaMs);
            renderSnapshot(snapshot, deltaMs);
            options.devtools.endProfilerFrame(fh);
            if (snapshot.tick === 1 || snapshot.tick - lastUiNotifyTick >= 10) {
              lastUiNotifyTick = snapshot.tick;
              options.onChange();
            }
          },
          stop() {
            options.onLifecycleEvent(
              "stop",
              `#${options.generation} character-controller-lab:stop`
            );
            driver?.stop?.();
          },
          dispose() {
            if (disposed) return;
            disposed = true;
            unregisterDevToolsSources();
            options.onLifecycleEvent(
              "dispose",
              `#${options.generation} character-controller-lab:dispose`
            );
            heldKeys.clear();
            dragging = false;
            prevJumpHeld = false;
            prevDiveHeld = false;
            inputSource.destroy();
            lab?.dispose();
            lab = undefined;
            courseRenderIds.clear();
            driver?.dispose();
            driver = undefined;
            if (slotId > 0) {
              options.viewportApi.close(slotId);
              slotId = 0;
            }
            resolveReady?.();
            options.onChange();
          }
        }
      }
    ]
  });

  const viewport: CharacterControllerLabViewportHandle = {
    host,
    uiRuntime: options.uiRuntime,
    inputSink: inputSource.sink,
    logicalSize: { width: LOGICAL_SIZE.width, height: LOGICAL_SIZE.height },
    open() {
      slotId = options.viewportApi.open();
      options.onChange();
      return slotId;
    },
    present(slot: number) {
      const raw = options.viewportApi.stats?.(slot);
      if (raw) {
        try {
          const parsed = (typeof raw === "string" ? JSON.parse(raw) : raw) as {
            format?: string;
            backend?: string;
          };
          const nextFormat = parsed.format ?? parsed.backend;
          if (nextFormat && nextFormat !== gpuFormat) {
            gpuFormat = nextFormat;
            options.onFormatChange(gpuFormat);
          }
        } catch {
          // ignore malformed stats
        }
      }
    },
    close(slot: number) {
      if (slot > 0 && slot === slotId) {
        options.viewportApi.close(slot);
        slotId = 0;
        options.onChange();
      }
    },
    focus(scope: "none" | "game") {
      inputScope = scope;
      if (scope === "none") {
        heldKeys.clear();
        dragging = false;
        prevJumpHeld = false;
        prevDiveHeld = false;
      }
      options.onChange();
    },
    key(key: string, down: boolean) {
      const k = key.toLowerCase();
      if (down) heldKeys.add(k);
      else heldKeys.delete(k);
    },
    pick() {},
    resize(width: number, height: number) {
      viewWidth = Math.max(1, Math.round(width));
      viewHeight = Math.max(1, Math.round(height));
      driver?.adapters().renderer.resize(viewWidth, viewHeight);
      if (snapshot) renderSnapshot(snapshot, 0);
    },
    subscribeStatus: options.subscribeStatus
  };

  const inspect = (): CharacterControllerLabParityState => {
    const snap = snapshot ?? lab?.snapshot();
    const pose = cameraController.pose();
    if (!snap) {
      return {
        tick: 0,
        mode: "loading",
        grounded: false,
        groundBodyId: null,
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        speedMs: 0,
        facingYaw: 0,
        queryCount: 0,
        slopeDeg: null,
        timers: { coyoteMs: 0, jumpBufferMs: 0, diveMs: 0, recoveryMs: 0, staggerMs: 0 },
        contacts: 0,
        courseCount: 0,
        stateSignature: "loading",
        camera: {
          yaw: round3(pose.state.yaw),
          pitch: round3(pose.state.pitch),
          distance: round3(pose.state.distance),
          renderedDistance: round3(pose.renderedDistance),
          occluded: pose.occluded,
          eye: pose.eye,
          target: pose.target
        },
        physicsImpl,
        traceCount: 0
      };
    }
    const speedMs = Math.hypot(snap.body.linearVelocity.x, snap.body.linearVelocity.z ?? 0);
    return {
      tick: snap.tick,
      mode: snap.motor.mode,
      grounded: snap.motor.grounded,
      groundBodyId: snap.motor.groundBodyId ?? null,
      position: {
        x: round3(snap.body.position.x),
        y: round3(snap.body.position.y),
        z: round3(snap.body.position.z ?? 0)
      },
      velocity: {
        x: round3(snap.body.linearVelocity.x),
        y: round3(snap.body.linearVelocity.y),
        z: round3(snap.body.linearVelocity.z ?? 0)
      },
      speedMs: round3(speedMs),
      facingYaw: round3(snap.motor.facingYaw),
      queryCount: snap.diagnostics?.queryCount ?? 0,
      slopeDeg:
        snap.diagnostics?.groundSlopeRadians === undefined
          ? null
          : round3((snap.diagnostics.groundSlopeRadians * 180) / Math.PI),
      timers: {
        coyoteMs: Math.round(snap.motor.coyoteRemainingMs),
        jumpBufferMs: Math.round(snap.motor.jumpBufferRemainingMs),
        diveMs: Math.round(snap.motor.diveRemainingMs),
        recoveryMs: Math.round(snap.motor.recoveryRemainingMs),
        staggerMs: Math.round(snap.motor.staggerRemainingMs)
      },
      contacts: snap.contacts.length,
      courseCount: snap.course.length,
      stateSignature: snap.stateSignature,
      camera: {
        yaw: round3(pose.state.yaw),
        pitch: round3(pose.state.pitch),
        distance: round3(pose.state.distance),
        renderedDistance: round3(pose.renderedDistance),
        occluded: pose.occluded,
        eye: [round3(pose.eye[0]), round3(pose.eye[1]), round3(pose.eye[2])],
        target: [round3(pose.target[0]), round3(pose.target[1]), round3(pose.target[2])]
      },
      physicsImpl,
      traceCount: snap.trace.length
    };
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

  const state = (): CharacterControllerLabUiState => {
    const p = inspect();
    const snap = snapshot;
    const diagPayload = snap
      ? {
          body: { position: p.position, velocity: p.velocity },
          motor: snap.motor,
          diagnostics: snap.diagnostics,
          camera: p.camera,
          contacts: p.contacts,
          signature: p.stateSignature
        }
      : { status: "loading" };
    return {
      loading,
      loadingDetail,
      physicsImpl,
      paused: snap?.paused ?? false,
      tick: p.tick,
      mode: p.mode.toUpperCase(),
      grounded: p.grounded,
      groundLabel: p.groundBodyId ? (p.groundBodyId.split(".").at(-1) ?? p.groundBodyId) : "NONE",
      speedMs: p.speedMs,
      queryCount: p.queryCount,
      slopeLabel: p.slopeDeg === null ? "--" : `${p.slopeDeg.toFixed(1)}°`,
      facingDeg: Math.round((p.facingYaw * 180) / Math.PI),
      timers: p.timers,
      cameraPose: cameraController.pose(),
      contactsCount: p.contacts,
      courseCount: p.courseCount,
      activeStation,
      inputScope,
      gpuFormat,
      labels: snap ? readLabels(snap) : [],
      stateSignature: p.stateSignature,
      diagnosticsJson: JSON.stringify(diagPayload, null, 2),
      traceLines: (snap?.trace ?? [])
        .slice(-10)
        .reverse()
        .map((entry) => ({
          tick: entry.tick,
          code: entry.code,
          label: entry.code.replace(/-/g, " ")
        }))
    };
  };

  return {
    viewport,
    host,
    ready: () => readyPromise,
    state,
    inspect,
    setPaused(next) {
      if (!lab) return;
      commit(lab.setPaused(next));
    },
    singleStep() {
      if (!lab) return;
      syncIntentToLab();
      commit(lab.singleStep());
    },
    queueStagger(durationMs) {
      if (!lab) return;
      commit(lab.queueStagger(durationMs));
    },
    applyExternalImpulse() {
      if (!lab) return;
      commit(lab.applyExternalImpulse());
    },
    moveToStation(stationId) {
      if (!lab) return;
      activeStation = stationId;
      cameraController.reset();
      commit(lab.moveToStation(stationId));
    },
    reset() {
      if (!lab) return;
      activeStation = "acceleration";
      cameraController.reset();
      commit(lab.reset());
    },
    applyCameraInput(input) {
      cameraController.applyInput(input);
      if (snapshot) {
        renderSnapshot(snapshot, FIXED_TICK_MS);
        options.onChange();
      }
    },
    setKeys(keys) {
      heldKeys.clear();
      if (keys.forward) heldKeys.add("w");
      if (keys.backward) heldKeys.add("s");
      if (keys.left) heldKeys.add("a");
      if (keys.right) heldKeys.add("d");
      if (keys.jump) heldKeys.add("space");
      if (keys.dive) heldKeys.add("shift");
    },
    advanceFixedTicks(count: number) {
      if (!lab) return inspect();
      for (let i = 0; i < count; i += 1) {
        syncIntentToLab();
        snapshot = lab.singleStep();
        renderSnapshot(snapshot, FIXED_TICK_MS);
      }
      options.onChange();
      return inspect();
    },
    async dispose() {
      await host.dispose();
    }
  };
}
