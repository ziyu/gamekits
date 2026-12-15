import {
  createConfiguredAppHost,
  createStandardAppProfile,
  createStandardCamera3DModule,
  defineGameApp
} from "@gamekits/app-host";
import { createAssetManager, type AssetManager } from "@gamekits/asset";
import { createCameraController3D, type CameraController3D } from "@gamekits/camera-core";
import {
  createWgpuDriver,
  type WgpuGameDriver,
  type WgpuNativeHostBridge,
  type WgpuUiAction,
  type WgpuUiMetrics,
  type WgpuUiPanelSnapshot
} from "@gamekits/driver-wgpu";
import { createEventBus } from "@gamekits/event-bus";
import { createGame, type GameRuntime } from "@gamekits/game-runtime";
import { createInputRouter, type InputActionEvent, type InputRouter } from "@gamekits/input-core";
import { createUiRuntime, type UiRuntime } from "@gamekits/ui-core";
import { createKootaWorld } from "@gamekits/world-koota";
import {
  createOrbitalSceneModule,
  DRONE_ASSET_ID,
  MONUMENT_ASSET_ID,
  type OrbitalSceneHandle
} from "./scene-module";

export const HUD_PANEL_ID = "hud.control";
export const ENTITY_PRESETS = [200, 2000, 5000, 10000] as const;

export type WgpuDemoBootOptions = {
  width: number;
  height: number;
  entityCount?: number;
  bridge?: WgpuNativeHostBridge;
};

export type WgpuDemoAppInstance = {
  boot(): Promise<void>;
  step(deltaMs: number, timestampMs?: number, hostMetrics?: Partial<WgpuUiMetrics>): void;
  resize(width: number, height: number): void;
  setEntityCount(count: number): void;
  getEntityCount(): number;
  dispatchUiAction(action: WgpuUiAction): void;
  getUiSnapshot(): WgpuUiPanelSnapshot;
  dispose(): Promise<void>;
  readonly assets: AssetManager;
  readonly camera: CameraController3D;
  readonly driver: WgpuGameDriver;
  readonly input: InputRouter;
  readonly scene: OrbitalSceneHandle;
  readonly ui: UiRuntime;
};

type DemoAppContext = {
  width: number;
  height: number;
  assets?: AssetManager | undefined;
  driver?: WgpuGameDriver | undefined;
  game?: GameRuntime | undefined;
  input?: InputRouter | undefined;
  ui?: UiRuntime | undefined;
};

const WGPU_DRIVER_ID = "wgpu";
const CAMERA_MOVE_SPEED = 24;
const ORBIT_SENSITIVITY = 0.0065;

const DEFAULT_CAMERA_VIEW = {
  mode: "free" as const,
  position: { x: 0, y: 20, z: 36 },
  target: { x: 0, y: 3.4, z: 0 },
  up: { x: 0, y: 1, z: 0 },
  projection: { kind: "perspective" as const, fovDegrees: 46, near: 0.25, far: 480 },
  zoom: 1
};

export function createWgpuNativeDemoApp(options: WgpuDemoBootOptions): WgpuDemoAppInstance {
  const width = Math.max(64, Math.trunc(options.width));
  const height = Math.max(64, Math.trunc(options.height));
  const initialEntityCount = options.entityCount ?? 2000;

  const camera = createCameraController3D({
    viewport: { width, height },
    state: DEFAULT_CAMERA_VIEW
  });

  const driver = createWgpuDriver({
    id: WGPU_DRIVER_ID,
    ...(options.bridge === undefined ? {} : { bridge: options.bridge }),
    clearColor: [0.035, 0.052, 0.088, 1.0],
    initialCapacity: Math.max(512, initialEntityCount + 16),
    renderMode: "manual",
    initialCamera: camera.getState()
  });

  const assetManager = createAssetManager({
    adapter: driver.adapters().assetLoader
  });
  assetManager.registerMany([
    {
      id: MONUMENT_ASSET_ID,
      type: "model",
      group: "scene-glb",
      source: { type: "resource", path: "beacon-monument.glb" }
    },
    {
      id: DRONE_ASSET_ID,
      type: "model",
      group: "scene-glb",
      source: { type: "resource", path: "orbital-drone.glb" }
    }
  ]);

  const uiRuntime = createUiRuntime();
  const inputRouter = createInputRouter();
  const heldKeys = new Set<string>();
  let draggingOrbit = false;
  let lastTimestampMs = 0;
  let uiDirty = true;
  let frameCounter = 0;
  let lastActionLabel: string | undefined;

  const latestMetrics: WgpuUiMetrics = {
    fps: 0,
    jsTickMs: 0,
    syncMs: 0,
    gpuMs: 0,
    totalMs: 0,
    drawCalls: 0,
    triangles: 0
  };

  const sceneBundle = createOrbitalSceneModule({
    renderer: driver.adapters().renderer,
    initialEntityCount,
    onStateChange() {
      uiDirty = true;
    }
  });

  const buildUiSnapshot = (): WgpuUiPanelSnapshot => {
    const uiSnap = uiRuntime.snapshot();
    const hudPanel = uiSnap.openPanels.find((panel) => panel.id === HUD_PANEL_ID);
    const native = driver.adapters().renderer.native();
    const hostInfo = native.hostInfo();

    return {
      id: HUD_PANEL_ID,
      title: hudPanel?.title ?? "GameKits Native wgpu HUD",
      visible: hudPanel !== undefined,
      focused: hudPanel?.focused ?? false,
      engineName: hostInfo?.jsEngine ?? "JS",
      gpuBackend: hostInfo?.gpuBackend ?? "wgpu",
      entityCount: sceneBundle.handle.getEntityCount(),
      entityPresets: ENTITY_PRESETS,
      paused: sceneBundle.handle.isPaused(),
      modelMode: sceneBundle.handle.getModelMode(),
      materialPreset: sceneBundle.handle.getMaterialPreset(),
      loadedMeshes: native.loadedMeshAssetIds(),
      metrics: { ...latestMetrics },
      focusScope: uiSnap.focus.scope,
      ...(lastActionLabel === undefined ? {} : { lastAction: lastActionLabel })
    };
  };

  const syncUiSnapshotToHost = (): void => {
    uiDirty = false;
    driver.adapters().renderer.native().submitUiSnapshot(buildUiSnapshot());
  };

  const handleUiAction = (action: WgpuUiAction): void => {
    uiRuntime.dispatch({
      type: action.type,
      target: HUD_PANEL_ID,
      payload: action,
      source: "native-egui"
    });

    switch (action.type) {
      case "ui.set_entity_count": {
        sceneBundle.handle.setEntityCount(action.count);
        lastActionLabel = `Entities -> ${action.count}`;
        break;
      }
      case "ui.toggle_pause": {
        const paused = sceneBundle.handle.togglePaused();
        lastActionLabel = paused ? "Paused" : "Resumed";
        break;
      }
      case "ui.set_model_mode": {
        sceneBundle.handle.setModelMode(action.mode);
        lastActionLabel = action.mode === "glb-pbr" ? "Mode -> PBR GLB" : "Mode -> Classic Cube";
        break;
      }
      case "ui.set_material_preset": {
        sceneBundle.handle.setMaterialPreset(action.preset);
        lastActionLabel = `Material -> ${action.preset}`;
        break;
      }
      case "ui.reset_camera": {
        camera.setState({
          ...DEFAULT_CAMERA_VIEW,
          viewport: { width: context.width, height: context.height }
        });
        driver.adapters().camera3D.applyCameraState(camera.getState());
        driver.adapters().renderer.native().flush();
        lastActionLabel = "Camera reset";
        break;
      }
      case "ui.toggle_hud": {
        uiRuntime.toggle(HUD_PANEL_ID);
        if (!uiRuntime.openPanels().some((panel) => panel.id === HUD_PANEL_ID)) {
          uiRuntime.setFocus({ scope: "game", reason: "hud.hidden" });
        }
        lastActionLabel = "HUD toggled";
        break;
      }
    }

    uiDirty = true;
    syncUiSnapshotToHost();
  };

  uiRuntime.subscribe(() => {
    uiDirty = true;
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
      id: "sim.scale.10000",
      name: "Scale 10000",
      defaultBindings: [{ device: "keyboard", code: "Digit4", phase: "pressed" }]
    });
    router.registerAction({
      id: "sim.toggle_pause",
      name: "Toggle Pause",
      defaultBindings: [{ device: "keyboard", code: "Space", phase: "pressed" }]
    });
    router.registerAction({
      id: "sim.toggle_model",
      name: "Toggle Model Mode",
      defaultBindings: [{ device: "keyboard", code: "KeyM", phase: "pressed" }]
    });
    router.registerAction({
      id: "sim.reset_camera",
      name: "Reset Camera",
      defaultBindings: [{ device: "keyboard", code: "KeyR", phase: "pressed" }]
    });
    router.registerAction({
      id: "ui.toggle_hud",
      name: "Toggle HUD",
      defaultBindings: [{ device: "keyboard", code: "KeyH", phase: "pressed" }]
    });
    router.registerAction({
      id: "cam.orbit.press",
      name: "Orbit Press",
      defaultBindings: [
        { device: "mouse", button: "left", phase: "pressed" },
        { device: "mouse", button: "left", phase: "released" }
      ]
    });
    router.registerAction({
      id: "cam.orbit.move",
      name: "Orbit Drag",
      defaultBindings: [{ device: "mouse", phase: "moved" }]
    });
    router.registerAction({
      id: "cam.zoom",
      name: "Camera Dolly",
      defaultBindings: [{ device: "mouse", phase: "scrolled" }]
    });

    router.addContext({
      id: "gameplay",
      priority: 10,
      enabled: true
    });

    router.onAction((event: InputActionEvent) => {
      switch (event.actionId) {
        case "cam.forward":
        case "cam.backward":
        case "cam.left":
        case "cam.right":
        case "cam.forward.arrow":
        case "cam.backward.arrow":
        case "cam.left.arrow":
        case "cam.right.arrow":
        case "cam.up":
        case "cam.down": {
          if (event.phase === "pressed") {
            heldKeys.add(event.actionId);
          } else if (event.phase === "released") {
            heldKeys.delete(event.actionId);
          }
          break;
        }
        case "sim.scale.200":
          handleUiAction({ type: "ui.set_entity_count", count: 200 });
          break;
        case "sim.scale.2000":
          handleUiAction({ type: "ui.set_entity_count", count: 2000 });
          break;
        case "sim.scale.5000":
          handleUiAction({ type: "ui.set_entity_count", count: 5000 });
          break;
        case "sim.scale.10000":
          handleUiAction({ type: "ui.set_entity_count", count: 10000 });
          break;
        case "sim.toggle_pause":
          handleUiAction({ type: "ui.toggle_pause" });
          break;
        case "sim.toggle_model": {
          const nextMode =
            sceneBundle.handle.getModelMode() === "glb-pbr" ? "cube-classic" : "glb-pbr";
          handleUiAction({ type: "ui.set_model_mode", mode: nextMode });
          break;
        }
        case "sim.reset_camera":
          handleUiAction({ type: "ui.reset_camera" });
          break;
        case "ui.toggle_hud":
          handleUiAction({ type: "ui.toggle_hud" });
          break;
        case "cam.orbit.press":
          draggingOrbit = event.phase === "pressed";
          break;
        case "cam.orbit.move": {
          if (draggingOrbit) {
            const dx = event.input.dx ?? 0;
            const dy = event.input.dy ?? 0;
            if (dx !== 0 || dy !== 0) {
              camera.orbit(-dx * ORBIT_SENSITIVITY, -dy * ORBIT_SENSITIVITY);
            }
          }
          break;
        }
        case "cam.zoom": {
          const wheel = event.input.wheelDelta ?? 0;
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
      { id: "assets", dependencies: ["drivers"] },
      { id: "renderer", dependencies: ["drivers"] },
      { id: "input", dependencies: ["drivers"] },
      { id: "ui" },
      { id: "game", dependencies: ["renderer", "input", "assets", "ui"] }
    ]
  });

  const context: DemoAppContext = { width, height };

  const profile = createStandardAppProfile<DemoAppContext>({
    id: "native-wgpu",
    expose({ context: ctx, state }) {
      ctx.assets = state.assets;
      ctx.driver = driver;
      ctx.game = state.game;
      ctx.input = state.input;
      ctx.ui = state.ui;
    },
    services: {
      drivers: {
        drivers: [driver],
        boot({ context: ctx }) {
          return { width: ctx.width, height: ctx.height };
        }
      },
      assets: {
        manager: assetManager,
        preloadGroups: () => ["scene-glb"]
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
      ui: {
        runtime: uiRuntime,
        panels: () => [
          {
            id: HUD_PANEL_ID,
            title: "GameKits Native HUD",
            kind: "hud",
            tags: ["native", "wgpu", "telemetry"]
          }
        ],
        openPanels: () => [HUD_PANEL_ID]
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
      sceneBundle.handle.initialize();
      await configured.host.start();
      uiRuntime.setFocus({ scope: "game", target: HUD_PANEL_ID, reason: "boot.hud_ready" });
      driver.adapters().camera3D.applyCameraState(camera.getState());
      driver.adapters().renderer.native().flush();
      syncUiSnapshotToHost();
    },
    step(deltaMs: number, timestampMs?: number, hostMetrics?: Partial<WgpuUiMetrics>) {
      lastTimestampMs = timestampMs ?? lastTimestampMs + deltaMs;
      frameCounter += 1;

      if (hostMetrics) {
        if (hostMetrics.fps !== undefined) latestMetrics.fps = hostMetrics.fps;
        if (hostMetrics.jsTickMs !== undefined) latestMetrics.jsTickMs = hostMetrics.jsTickMs;
        if (hostMetrics.syncMs !== undefined) latestMetrics.syncMs = hostMetrics.syncMs;
        if (hostMetrics.gpuMs !== undefined) latestMetrics.gpuMs = hostMetrics.gpuMs;
        if (hostMetrics.totalMs !== undefined) latestMetrics.totalMs = hostMetrics.totalMs;
        if (hostMetrics.drawCalls !== undefined) latestMetrics.drawCalls = hostMetrics.drawCalls;
        if (hostMetrics.triangles !== undefined) latestMetrics.triangles = hostMetrics.triangles;
      }

      const polledActions = driver.adapters().renderer.native().pollUiActions();
      for (const action of polledActions) {
        handleUiAction(action);
      }

      applyHeldCameraMovement(deltaMs);
      configured.host.tick(deltaMs);

      if (uiDirty || frameCounter <= 6 || frameCounter % 10 === 0) {
        syncUiSnapshotToHost();
      }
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
      handleUiAction({ type: "ui.set_entity_count", count });
    },
    getEntityCount() {
      return sceneBundle.handle.getEntityCount();
    },
    dispatchUiAction: handleUiAction,
    getUiSnapshot: buildUiSnapshot,
    async dispose() {
      await configured.host.dispose();
    },
    assets: assetManager,
    camera,
    driver,
    input: inputRouter,
    scene: sceneBundle.handle,
    ui: uiRuntime
  };
}
