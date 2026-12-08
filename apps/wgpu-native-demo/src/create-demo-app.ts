import {
  createConfiguredAppHost,
  createStandardAppProfile,
  createStandardCamera3DModule,
  defineGameApp
} from "@gamekits/app-host";
import { createCameraController3D, type CameraController3D } from "@gamekits/camera-core";
import {
  createWgpuDriver,
  type WgpuGameDriver,
  type WgpuNativeHostBridge
} from "@gamekits/driver-wgpu";
import { createEventBus } from "@gamekits/event-bus";
import { createGame, type GameRuntime } from "@gamekits/game-runtime";
import { createInputRouter, type InputActionEvent, type InputRouter } from "@gamekits/input-core";
import { createKootaWorld } from "@gamekits/world-koota";
import { createOrbitalSceneModule, type OrbitalSceneHandle } from "./scene-module";

export type WgpuDemoBootOptions = {
  width: number;
  height: number;
  entityCount?: number;
  bridge?: WgpuNativeHostBridge;
};

export type WgpuDemoAppInstance = {
  boot(): Promise<void>;
  step(deltaMs: number, timestampMs?: number): void;
  resize(width: number, height: number): void;
  setEntityCount(count: number): void;
  getEntityCount(): number;
  dispose(): Promise<void>;
  readonly camera: CameraController3D;
  readonly driver: WgpuGameDriver;
  readonly input: InputRouter;
  readonly scene: OrbitalSceneHandle;
};

type DemoAppContext = {
  width: number;
  height: number;
  driver?: WgpuGameDriver | undefined;
  game?: GameRuntime | undefined;
  input?: InputRouter | undefined;
};

const WGPU_DRIVER_ID = "wgpu";
const CAMERA_MOVE_SPEED = 24; // world units / second
const ORBIT_SENSITIVITY = 0.0065;

export function createWgpuNativeDemoApp(options: WgpuDemoBootOptions): WgpuDemoAppInstance {
  const width = Math.max(64, Math.trunc(options.width));
  const height = Math.max(64, Math.trunc(options.height));
  const initialEntityCount = options.entityCount ?? 2000;

  const camera = createCameraController3D({
    viewport: { width, height },
    state: {
      mode: "free",
      position: { x: 0, y: 26, z: 48 },
      target: { x: 0, y: 2.2, z: 0 },
      up: { x: 0, y: 1, z: 0 },
      projection: { kind: "perspective", fovDegrees: 48, near: 0.25, far: 450 },
      zoom: 1
    }
  });

  const driver = createWgpuDriver({
    id: WGPU_DRIVER_ID,
    ...(options.bridge === undefined ? {} : { bridge: options.bridge }),
    clearColor: [0.045, 0.065, 0.105, 1.0],
    initialCapacity: Math.max(512, initialEntityCount + 16),
    renderMode: "manual",
    initialCamera: camera.getState()
  });

  const inputRouter = createInputRouter();
  const heldKeys = new Set<string>();
  let draggingOrbit = false;
  let lastTimestampMs = 0;

  const sceneBundle = createOrbitalSceneModule({
    renderer: driver.adapters().renderer,
    initialEntityCount
  });

  const configureInput = (router: InputRouter): void => {
    const bindings: Array<{ id: string; name: string; code: string }> = [
      { id: "cam.forward", name: "Move Forward", code: "KeyW" },
      { id: "cam.backward", name: "Move Backward", code: "KeyS" },
      { id: "cam.left", name: "Move Left", code: "KeyA" },
      { id: "cam.right", name: "Move Right", code: "KeyD" },
      { id: "cam.forward.arrow", name: "Move Forward Arrow", code: "ArrowUp" },
      { id: "cam.backward.arrow", name: "Move Backward Arrow", code: "ArrowDown" },
      { id: "cam.left.arrow", name: "Move Left Arrow", code: "ArrowLeft" },
      { id: "cam.right.arrow", name: "Move Right Arrow", code: "ArrowRight" },
      { id: "cam.up", name: "Move Up", code: "KeyE" },
      { id: "cam.down", name: "Move Down", code: "KeyQ" }
    ];

    for (const item of bindings) {
      router.registerAction({
        id: item.id,
        name: item.name,
        defaultBindings: [
          { device: "keyboard", code: item.code, phase: "pressed" },
          { device: "keyboard", code: item.code, phase: "released" }
        ]
      });
    }

    router.registerAction({
      id: "sim.scale.200",
      name: "Scale 200",
      defaultBindings: [{ device: "keyboard", code: "Digit1", phase: "pressed" }]
    });
    router.registerAction({
      id: "sim.scale.2000",
      name: "Scale 2000",
      defaultBindings: [{ device: "keyboard", code: "Digit2", phase: "pressed" }]
    });
    router.registerAction({
      id: "sim.scale.5000",
      name: "Scale 5000",
      defaultBindings: [{ device: "keyboard", code: "Digit3", phase: "pressed" }]
    });
    router.registerAction({
      id: "sim.toggle_pause",
      name: "Toggle Pause",
      defaultBindings: [{ device: "keyboard", code: "Space", phase: "pressed" }]
    });
    router.registerAction({
      id: "cam.drag",
      name: "Drag Orbit",
      defaultBindings: [
        { device: "mouse", button: "left", phase: "pressed" },
        { device: "mouse", button: "left", phase: "released" }
      ]
    });
    router.registerAction({
      id: "cam.pointer_move",
      name: "Pointer Move",
      defaultBindings: [{ device: "mouse", phase: "moved" }]
    });
    router.registerAction({
      id: "cam.wheel",
      name: "Camera Zoom",
      defaultBindings: [{ device: "mouse", phase: "scrolled" }]
    });

    router.addContext({
      id: "gameplay",
      priority: 10,
      enabled: true
    });

    router.onAction((action: InputActionEvent) => {
      switch (action.actionId) {
        case "cam.forward":
        case "cam.forward.arrow":
        case "cam.backward":
        case "cam.backward.arrow":
        case "cam.left":
        case "cam.left.arrow":
        case "cam.right":
        case "cam.right.arrow":
        case "cam.up":
        case "cam.down":
          if (action.phase === "pressed") heldKeys.add(action.actionId);
          if (action.phase === "released") heldKeys.delete(action.actionId);
          break;
        case "sim.scale.200":
          sceneBundle.handle.setEntityCount(200);
          break;
        case "sim.scale.2000":
          sceneBundle.handle.setEntityCount(2000);
          break;
        case "sim.scale.5000":
          sceneBundle.handle.setEntityCount(5000);
          break;
        case "sim.toggle_pause":
          sceneBundle.handle.togglePaused();
          break;
        case "cam.drag":
          draggingOrbit = action.phase === "pressed";
          break;
        case "cam.pointer_move":
          if (draggingOrbit) {
            const dx = action.input.dx ?? 0;
            const dy = action.input.dy ?? 0;
            if (dx !== 0 || dy !== 0) {
              camera.orbit(-dx * ORBIT_SENSITIVITY, dy * ORBIT_SENSITIVITY);
            }
          }
          break;
        case "cam.wheel": {
          const wheel = action.input.wheelDelta ?? 0;
          if (wheel !== 0) {
            const factor = wheel > 0 ? 1.08 : 0.92;
            camera.dolly(factor);
          }
          break;
        }
      }
    });
  };

  const applyHeldCameraMovement = (deltaMs: number): void => {
    if (heldKeys.size === 0) {
      return;
    }
    const dt = deltaMs / 1000;
    const state = camera.getState();
    // Compute horizontal forward and right vectors from camera look direction.
    const fx = state.target.x - state.position.x;
    const fz = state.target.z - state.position.z;
    const fLen = Math.hypot(fx, fz) || 1;
    const fwdX = fx / fLen;
    const fwdZ = fz / fLen;
    const rightX = -fwdZ;
    const rightZ = fwdX;

    let moveFwd = 0;
    let moveRight = 0;
    let moveUp = 0;
    if (heldKeys.has("cam.forward") || heldKeys.has("cam.forward.arrow")) moveFwd += 1;
    if (heldKeys.has("cam.backward") || heldKeys.has("cam.backward.arrow")) moveFwd -= 1;
    if (heldKeys.has("cam.right") || heldKeys.has("cam.right.arrow")) moveRight += 1;
    if (heldKeys.has("cam.left") || heldKeys.has("cam.left.arrow")) moveRight -= 1;
    if (heldKeys.has("cam.up")) moveUp += 1;
    if (heldKeys.has("cam.down")) moveUp -= 1;

    if (moveFwd !== 0 || moveRight !== 0 || moveUp !== 0) {
      const step = CAMERA_MOVE_SPEED * dt;
      camera.pan({
        x: (fwdX * moveFwd + rightX * moveRight) * step,
        y: moveUp * step,
        z: (fwdZ * moveFwd + rightZ * moveRight) * step
      });
    }
  };

  const app = defineGameApp({
    id: "wgpu-native-demo",
    services: [
      { id: "drivers" },
      { id: "renderer", dependencies: ["drivers"] },
      { id: "input", dependencies: ["drivers"] },
      { id: "game", dependencies: ["renderer", "input"] }
    ]
  });

  const context: DemoAppContext = { width, height };

  const profile = createStandardAppProfile<DemoAppContext>({
    id: "native-wgpu",
    expose({ context: ctx, state }) {
      ctx.driver = driver;
      ctx.game = state.game;
      ctx.input = state.input;
    },
    services: {
      drivers: {
        drivers: [driver],
        boot({ context: ctx }) {
          return { width: ctx.width, height: ctx.height };
        }
      },
      renderer: {
        driver: WGPU_DRIVER_ID
      },
      input: {
        router: inputRouter,
        configure(_ctx, router) {
          configureInput(router);
        },
        driverSources: [{ driver: WGPU_DRIVER_ID }]
      },
      game: {
        createRuntime() {
          const cameraModule = createStandardCamera3DModule({
            controller: camera,
            sync(state) {
              driver.adapters().camera3D.applyCameraState(state);
            }
          });
          return createGame({
            seed: "wgpu-native-demo-42",
            world: createKootaWorld(),
            eventBus: createEventBus(),
            timing: {
              mode: "variable"
            },
            modules: [cameraModule, sceneBundle.module]
          });
        }
      }
    }
  });

  const configured = createConfiguredAppHost({
    app,
    profile,
    context,
    clock: () => lastTimestampMs
  });

  return {
    async boot() {
      await configured.host.boot();
      await configured.host.start();
      // Sync initial camera + instances into the host immediately.
      driver.adapters().camera3D.applyCameraState(camera.getState());
      driver.adapters().renderer.native().flush();
    },
    step(deltaMs: number, timestampMs?: number) {
      lastTimestampMs = timestampMs ?? lastTimestampMs + deltaMs;
      applyHeldCameraMovement(deltaMs);
      configured.host.tick(deltaMs);
    },
    resize(nextWidth: number, nextHeight: number) {
      const w = Math.max(1, Math.trunc(nextWidth));
      const h = Math.max(1, Math.trunc(nextHeight));
      context.width = w;
      context.height = h;
      camera.setState({ viewport: { width: w, height: h } });
      driver.resize?.({ width: w, height: h });
      driver.adapters().camera3D.applyCameraState(camera.getState());
      driver.adapters().renderer.native().flush();
    },
    setEntityCount(count: number) {
      sceneBundle.handle.setEntityCount(count);
    },
    getEntityCount() {
      return sceneBundle.handle.getEntityCount();
    },
    async dispose() {
      await configured.host.dispose();
    },
    camera,
    driver,
    input: inputRouter,
    scene: sceneBundle.handle
  };
}
