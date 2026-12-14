import { createAppHost } from "@gamekits/app-host";
import {
  createNshWgpuHostBridge,
  createWgpuDriver,
  type WgpuGameDriver
} from "@gamekits/driver-wgpu";
import { createInputRouter, type NormalizedInputEvent } from "@gamekits/input-core";
import { createNshInputSource } from "@gamekits/nsh-ui/input";
import { loadPhysics3d } from "@gamekits/nsh-profile/physics3d";
import { createCharacterControllerLabCameraController } from "./camera-math";
import type { CharacterControllerLabStationId } from "./course";
import { characterControllerLabIntent } from "./motor";
import {
  createCharacterControllerLab,
  type CharacterControllerLabController,
  type CharacterControllerLabSnapshot
} from "./runtime";

import { createCharacterRenderer } from "./render";
import type {
  CharacterControllerLabSession,
  CharacterControllerLabUiState,
  CharacterControllerLabParityState,
  CharacterControllerLabViewportHandle,
  CharacterSessionOptions
} from "./session-types";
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

const GROUPS = {
  runner: 0b0001,
  course: 0b0010,
  dynamic: 0b0100
} as const;

const FIXED_TICK_MS = 1000 / 60;
const LOGICAL_SIZE = { width: 1180, height: 760 } as const;

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function createCharacterControllerLabSession(
  options: CharacterSessionOptions
): CharacterControllerLabSession {
  const inputRouter = createInputRouter();
  const cameraController = createCharacterControllerLabCameraController();

  let lab: CharacterControllerLabController | undefined;
  let snapshot: CharacterControllerLabSnapshot | undefined;
  let driver: WgpuGameDriver | undefined;
  let slotId = 0;
  let viewWidth: number = LOGICAL_SIZE.width;
  let viewHeight: number = LOGICAL_SIZE.height;
  const renderer = createCharacterRenderer(cameraController);
  const renderSnapshot = (snap: CharacterControllerLabSnapshot, deltaMs: number) => {
    if (driver) renderer.renderSnapshot(driver, snap, deltaMs, viewWidth, viewHeight);
  };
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

            const physics = await loadPhysics3d(GROUPS);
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
            renderer.clear();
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
      labels: snap ? renderer.readLabels(snap) : [],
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
    isPaused: () => snapshot?.paused ?? false,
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
