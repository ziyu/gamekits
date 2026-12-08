import {
  createAnimatorHandle,
  createAnimatorModule,
  type AnimatorHandle,
  type AnimatorMarkerEvent
} from "@gamekits/animator-core";
import {
  createConfiguredAppHost,
  createStandardAppProfile,
  createStandardCamera3DModule,
  defineGameApp
} from "@gamekits/app-host";
import { createAssetManager, type AssetManager } from "@gamekits/asset";
import type { GameAudio } from "@gamekits/audio-core";
import { createCameraController3D, type CameraController3D } from "@gamekits/camera-core";
import {
  createWgpuDriver,
  type WgpuGameDriver,
  type WgpuMaterialPreset,
  type WgpuModelMode,
  type WgpuNativeHostBridge,
  type WgpuUiAction,
  type WgpuUiMetrics,
  type WgpuUiPanelSnapshot
} from "@gamekits/driver-wgpu";
import { createEventBus } from "@gamekits/event-bus";
import { createGame, type GameRuntime } from "@gamekits/game-runtime";
import { createInputRouter, type InputActionEvent, type InputRouter } from "@gamekits/input-core";
import type { SaveManager } from "@gamekits/save";
import { createUiRuntime, type UiRuntime } from "@gamekits/ui-core";
import { createKootaWorld } from "@gamekits/world-koota";
import {
  createDemoAnimatorDataRegistry,
  GUARDIAN_ASSET_ID,
  GUARDIAN_BINDING_ID,
  HERO_CONTROLLER_ID,
  HERO_WALKER_OBJECT_ID,
  WING_LEFT_CONTROLLER_ID,
  WING_LEFT_OBJECT_ID,
  WING_RIGHT_CONTROLLER_ID,
  WING_RIGHT_OBJECT_ID
} from "./animator-setup";
import {
  createDemoGameAudio,
  DEMO_BGM_TRACK_ID,
  DEMO_HERO_EMITTER_ID,
  DEMO_LISTENER_ID,
  DEMO_SFX_ACTION_SALUTE,
  DEMO_SFX_FOOTSTEP_LEFT,
  DEMO_SFX_FOOTSTEP_RIGHT,
  DEMO_SFX_UI_CLICK
} from "./audio-setup";
import { createDemoSaveManager, DEMO_SAVE_SLOT_ID, type DemoSaveSnapshot } from "./save-setup";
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
  loadOnStart?: boolean;
  bridge?: WgpuNativeHostBridge;
};

export type WgpuDemoRuntimeState = DemoSaveSnapshot & {
  footstepMarkersFired: number;
  saluteMarkersFired: number;
  audioSfxTriggered: number;
  audioMode: string;
  saveStatus: string;
  lastSaveOk: boolean;
  lastLoadOk: boolean;
};

export type WgpuDemoAppInstance = {
  boot(): Promise<void>;
  step(deltaMs: number, timestampMs?: number, hostMetrics?: Partial<WgpuUiMetrics>): void;
  resize(width: number, height: number): void;
  setEntityCount(count: number): void;
  getEntityCount(): number;
  setAnimatorState(state: "idle" | "walk"): void;
  triggerAnimatorAction(): void;
  saveGame(slotId?: string): Promise<boolean>;
  loadGame(slotId?: string): Promise<boolean>;
  getDemoState(): WgpuDemoRuntimeState;
  dispatchUiAction(action: WgpuUiAction): void;
  getUiSnapshot(): WgpuUiPanelSnapshot;
  dispose(): Promise<void>;
  readonly animator: AnimatorHandle;
  readonly assets: AssetManager;
  readonly audio: GameAudio;
  readonly camera: CameraController3D;
  readonly driver: WgpuGameDriver;
  readonly input: InputRouter;
  readonly saveManager: SaveManager;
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
  position: { x: 2.6, y: 6.8, z: 24.0 },
  target: { x: 1.4, y: 3.1, z: 9.2 },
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
    initialCapacity: Math.max(512, initialEntityCount + 32),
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
    },
    {
      id: GUARDIAN_ASSET_ID,
      type: "model",
      group: "scene-glb",
      source: { type: "resource", path: "guardian-walker.glb" }
    }
  ]);

  const animatorDataRegistry = createDemoAnimatorDataRegistry();
  const animatorHandle = createAnimatorHandle();
  const audio = createDemoGameAudio(driver.adapters().audioBackend);
  const uiRuntime = createUiRuntime();
  const inputRouter = createInputRouter();
  const heldKeys = new Set<string>();

  let draggingOrbit = false;
  let lastTimestampMs = 0;
  let uiDirty = true;
  let frameCounter = 0;
  let lastActionLabel: string | undefined;

  // Phase 3 live subsystem state (mirrored to HUD and persisted via @gamekits/save).
  let animatorState: "idle" | "walk" = "walk";
  let footstepMarkersFired = 0;
  let saluteMarkersFired = 0;
  let audioBgmEnabled = true;
  let audioMuted = false;
  let audioVolume = 0.8;
  let audioSfxTriggered = 0;
  let saveStatus = "Ready";
  let lastSaveOk = false;
  let lastLoadOk = false;
  let guardiansBound = false;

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

  const syncAudioMix = (): void => {
    audio.mix.setBus("master", {
      volume: audioVolume,
      muted: audioMuted
    });
  };

  const syncBgmPlayback = (): void => {
    const musicState = audio.music.getState();
    if (audioBgmEnabled) {
      if (musicState.status !== "playing") {
        audio.music.play(DEMO_BGM_TRACK_ID);
      }
    } else if (musicState.status === "playing" || musicState.status === "paused") {
      audio.music.stop({ fadeMs: 0 });
    }
  };

  const playSfxEvent = (eventId: string, opts?: { emitterId?: string }): void => {
    const res = audio.sfx.play(eventId, opts);
    if (res.status === "playing" || res.status === "scheduled") {
      audioSfxTriggered += 1;
      uiDirty = true;
    }
  };

  const syncSpatialListenerFromCamera = (): void => {
    const cam = camera.getState();
    const dx = cam.target.x - cam.position.x;
    const dy = cam.target.y - cam.position.y;
    const dz = cam.target.z - cam.position.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    audio.spatial.setListener({
      id: DEMO_LISTENER_ID,
      transform: {
        position: { x: cam.position.x, y: cam.position.y, z: cam.position.z },
        forward: { x: dx / len, y: dy / len, z: dz / len },
        up: { x: cam.up.x, y: cam.up.y, z: cam.up.z }
      }
    });
  };

  const applyAnimatorState = (nextState: "idle" | "walk"): void => {
    animatorState = nextState;
    const moving = nextState === "walk";
    if (animatorHandle.isBound() && guardiansBound) {
      animatorHandle.setParameter(HERO_CONTROLLER_ID, "moving", moving);
      animatorHandle.setParameter(WING_LEFT_CONTROLLER_ID, "moving", moving);
      animatorHandle.setParameter(WING_RIGHT_CONTROLLER_ID, "moving", moving);
    }
    uiDirty = true;
  };

  const triggerSaluteAction = (): void => {
    if (animatorHandle.isBound() && guardiansBound) {
      animatorHandle.trigger(HERO_CONTROLLER_ID, "salute");
      animatorHandle.trigger(WING_LEFT_CONTROLLER_ID, "salute");
      animatorHandle.trigger(WING_RIGHT_CONTROLLER_ID, "salute");
    }
    uiDirty = true;
  };

  const handleAnimatorMarker = (marker: AnimatorMarkerEvent): void => {
    if (marker.controllerId !== HERO_CONTROLLER_ID) {
      return;
    }
    if (marker.markerId === "footstep_left") {
      footstepMarkersFired += 1;
      playSfxEvent(DEMO_SFX_FOOTSTEP_LEFT, { emitterId: DEMO_HERO_EMITTER_ID });
    } else if (marker.markerId === "footstep_right") {
      footstepMarkersFired += 1;
      playSfxEvent(DEMO_SFX_FOOTSTEP_RIGHT, { emitterId: DEMO_HERO_EMITTER_ID });
    } else if (marker.markerId === "salute_peak") {
      saluteMarkersFired += 1;
      playSfxEvent(DEMO_SFX_ACTION_SALUTE, { emitterId: DEMO_HERO_EMITTER_ID });
    }
  };

  const captureSaveSnapshot = (): DemoSaveSnapshot => {
    const cam = camera.getState();
    return {
      entityCount: sceneBundle.handle.getEntityCount(),
      paused: sceneBundle.handle.isPaused(),
      modelMode: sceneBundle.handle.getModelMode(),
      materialPreset: sceneBundle.handle.getMaterialPreset(),
      animatorState,
      audioBgmEnabled,
      audioMuted,
      audioVolume,
      camera: {
        position: { x: cam.position.x, y: cam.position.y, z: cam.position.z },
        target: { x: cam.target.x, y: cam.target.y, z: cam.target.z },
        zoom: cam.zoom
      }
    };
  };

  const restoreSaveSnapshot = (snap: DemoSaveSnapshot): void => {
    sceneBundle.handle.setEntityCount(snap.entityCount);
    sceneBundle.handle.setPaused(Boolean(snap.paused));
    sceneBundle.handle.setModelMode(snap.modelMode as WgpuModelMode);
    sceneBundle.handle.setMaterialPreset(snap.materialPreset as WgpuMaterialPreset);
    applyAnimatorState(snap.animatorState);

    audioBgmEnabled = Boolean(snap.audioBgmEnabled);
    audioMuted = Boolean(snap.audioMuted);
    audioVolume = Math.max(0, Math.min(1, Number(snap.audioVolume) || 0));
    syncAudioMix();
    syncBgmPlayback();

    if (snap.camera) {
      camera.setState({
        position: { ...snap.camera.position },
        target: { ...snap.camera.target },
        zoom: snap.camera.zoom,
        viewport: { width: context.width, height: context.height }
      });
      driver.adapters().camera3D.applyCameraState(camera.getState());
      syncSpatialListenerFromCamera();
    }

    driver.adapters().renderer.native().flush();
    uiDirty = true;
  };

  const saveManager = createDemoSaveManager({
    store: driver.adapters().saveStore,
    captureState: captureSaveSnapshot,
    restoreState: restoreSaveSnapshot,
    clock: () => Math.max(1, Math.trunc(lastTimestampMs || Date.now()))
  });

  const saveGame = async (slotId = DEMO_SAVE_SLOT_ID): Promise<boolean> => {
    try {
      await saveManager.save(slotId, {
        metadata: {
          label: `Guardian Save (${sceneBundle.handle.getEntityCount()} ECS)`,
          playtimeMs: Math.trunc(sceneBundle.handle.simTimeSeconds() * 1000)
        },
        runtime: {
          seed: "wgpu-native-demo-42",
          clock: {
            elapsed: Math.max(0, lastTimestampMs),
            ticks: frameCounter
          }
        }
      });
      saveStatus = `Saved ${slotId}`;
      lastSaveOk = true;
      lastActionLabel = `Saved ${slotId}`;
      uiDirty = true;
      syncUiSnapshotToHost();
      return true;
    } catch (err) {
      saveStatus = `Save err: ${err instanceof Error ? err.message : String(err)}`;
      lastSaveOk = false;
      uiDirty = true;
      syncUiSnapshotToHost();
      return false;
    }
  };

  const loadGame = async (slotId = DEMO_SAVE_SLOT_ID): Promise<boolean> => {
    try {
      await saveManager.load(slotId, { restore: true });
      saveStatus = `Loaded ${slotId}`;
      lastLoadOk = true;
      lastActionLabel = `Loaded ${slotId}`;
      uiDirty = true;
      syncUiSnapshotToHost();
      return true;
    } catch (err) {
      saveStatus = `Load err: ${err instanceof Error ? err.message : String(err)}`;
      lastLoadOk = false;
      uiDirty = true;
      syncUiSnapshotToHost();
      return false;
    }
  };

  const resolveAudioMode = (): string => {
    const stats = driver.adapters().audioBackend.nativeStats();
    if (stats?.mode) return stats.mode;
    return driver.adapters().renderer.native().hostInfo()?.audioMode ?? "headless-virtual";
  };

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
      ...(lastActionLabel === undefined ? {} : { lastAction: lastActionLabel }),
      animatorState,
      footstepMarkers: footstepMarkersFired,
      audioMode: resolveAudioMode(),
      audioSfxCount: audioSfxTriggered,
      audioBgmEnabled,
      audioMuted,
      audioVolume,
      saveStatus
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
        playSfxEvent(DEMO_SFX_UI_CLICK);
        break;
      }
      case "ui.toggle_pause": {
        const paused = sceneBundle.handle.togglePaused();
        lastActionLabel = paused ? "Paused" : "Resumed";
        playSfxEvent(DEMO_SFX_UI_CLICK);
        break;
      }
      case "ui.set_model_mode": {
        sceneBundle.handle.setModelMode(action.mode);
        lastActionLabel = action.mode === "glb-pbr" ? "Mode -> PBR GLB" : "Mode -> Classic Cube";
        playSfxEvent(DEMO_SFX_UI_CLICK);
        break;
      }
      case "ui.set_material_preset": {
        sceneBundle.handle.setMaterialPreset(action.preset);
        lastActionLabel = `Material -> ${action.preset}`;
        playSfxEvent(DEMO_SFX_UI_CLICK);
        break;
      }
      case "ui.reset_camera": {
        camera.setState({
          ...DEFAULT_CAMERA_VIEW,
          viewport: { width: context.width, height: context.height }
        });
        driver.adapters().camera3D.applyCameraState(camera.getState());
        syncSpatialListenerFromCamera();
        driver.adapters().renderer.native().flush();
        lastActionLabel = "Camera reset";
        playSfxEvent(DEMO_SFX_UI_CLICK);
        break;
      }
      case "ui.toggle_hud": {
        uiRuntime.toggle(HUD_PANEL_ID);
        if (!uiRuntime.openPanels().some((panel) => panel.id === HUD_PANEL_ID)) {
          uiRuntime.setFocus({ scope: "game", reason: "hud.hidden" });
        }
        lastActionLabel = "HUD toggled";
        playSfxEvent(DEMO_SFX_UI_CLICK);
        break;
      }
      case "ui.set_animator_state": {
        applyAnimatorState(action.state);
        lastActionLabel = `Animator -> ${action.state}`;
        playSfxEvent(DEMO_SFX_UI_CLICK);
        break;
      }
      case "ui.trigger_animator_action": {
        triggerSaluteAction();
        lastActionLabel = "Action -> Salute";
        playSfxEvent(DEMO_SFX_UI_CLICK);
        break;
      }
      case "ui.toggle_bgm": {
        audioBgmEnabled = !audioBgmEnabled;
        syncBgmPlayback();
        lastActionLabel = audioBgmEnabled ? "BGM -> On" : "BGM -> Off";
        playSfxEvent(DEMO_SFX_UI_CLICK);
        break;
      }
      case "ui.toggle_mute": {
        audioMuted = !audioMuted;
        syncAudioMix();
        lastActionLabel = audioMuted ? "Audio Muted" : "Audio Unmuted";
        break;
      }
      case "ui.set_audio_volume": {
        audioVolume = Math.max(0, Math.min(1, action.volume));
        syncAudioMix();
        lastActionLabel = `Volume -> ${Math.round(audioVolume * 100)}%`;
        playSfxEvent(DEMO_SFX_UI_CLICK);
        break;
      }
      case "ui.save_game": {
        playSfxEvent(DEMO_SFX_UI_CLICK);
        void saveGame(action.slotId ?? DEMO_SAVE_SLOT_ID);
        break;
      }
      case "ui.load_game": {
        playSfxEvent(DEMO_SFX_UI_CLICK);
        void loadGame(action.slotId ?? DEMO_SAVE_SLOT_ID);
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
      id: "anim.action",
      name: "Animator Salute Action",
      defaultBindings: [{ device: "keyboard", code: "KeyF", phase: "pressed" }]
    });
    router.registerAction({
      id: "audio.toggle_bgm",
      name: "Toggle BGM",
      defaultBindings: [{ device: "keyboard", code: "KeyB", phase: "pressed" }]
    });
    router.registerAction({
      id: "audio.toggle_mute",
      name: "Toggle Audio Mute",
      defaultBindings: [{ device: "keyboard", code: "KeyU", phase: "pressed" }]
    });
    router.registerAction({
      id: "save.quick_save",
      name: "Quick Save",
      defaultBindings: [{ device: "keyboard", code: "F5", phase: "pressed" }]
    });
    router.registerAction({
      id: "save.quick_load",
      name: "Quick Load",
      defaultBindings: [{ device: "keyboard", code: "F9", phase: "pressed" }]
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
        case "anim.action":
          handleUiAction({ type: "ui.trigger_animator_action" });
          break;
        case "audio.toggle_bgm":
          handleUiAction({ type: "ui.toggle_bgm" });
          break;
        case "audio.toggle_mute":
          handleUiAction({ type: "ui.toggle_mute" });
          break;
        case "save.quick_save":
          handleUiAction({ type: "ui.save_game", slotId: DEMO_SAVE_SLOT_ID });
          break;
        case "save.quick_load":
          handleUiAction({ type: "ui.load_game", slotId: DEMO_SAVE_SLOT_ID });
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
          const animatorModule = createAnimatorModule({
            id: "wgpu.demo.animator",
            dataRegistry: animatorDataRegistry,
            adapter: driver.adapters().animation,
            handle: animatorHandle,
            onMarker: handleAnimatorMarker
          });
          return createGame({
            seed: "wgpu-native-demo-42",
            world: createKootaWorld(),
            eventBus: createEventBus(),
            timing: {
              mode: "variable"
            },
            modules: [cameraModule, animatorModule, sceneBundle.module]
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

  const bindGuardianSquadAnimators = (): void => {
    if (guardiansBound || !sceneBundle.handle.hasGuardianSquad() || !animatorHandle.isBound()) {
      return;
    }
    const moving = animatorState === "walk";
    animatorHandle.bind({
      controllerId: HERO_CONTROLLER_ID,
      bindingId: GUARDIAN_BINDING_ID,
      renderObjectId: HERO_WALKER_OBJECT_ID
    });
    animatorHandle.setParameters(HERO_CONTROLLER_ID, { moving, walkSpeed: 1.0 });

    animatorHandle.bind({
      controllerId: WING_LEFT_CONTROLLER_ID,
      bindingId: GUARDIAN_BINDING_ID,
      renderObjectId: WING_LEFT_OBJECT_ID
    });
    animatorHandle.setParameters(WING_LEFT_CONTROLLER_ID, { moving, walkSpeed: 0.92 });

    animatorHandle.bind({
      controllerId: WING_RIGHT_CONTROLLER_ID,
      bindingId: GUARDIAN_BINDING_ID,
      renderObjectId: WING_RIGHT_OBJECT_ID
    });
    animatorHandle.setParameters(WING_RIGHT_CONTROLLER_ID, { moving, walkSpeed: 1.08 });
    guardiansBound = true;
  };

  return {
    async boot() {
      await configured.host.boot();
      sceneBundle.handle.initialize();
      await configured.host.start();

      bindGuardianSquadAnimators();

      // Unlock native audio backend, configure spatial listener/emitter & start ambient BGM.
      await audio.unlock();
      syncAudioMix();
      syncSpatialListenerFromCamera();
      const heroPos = sceneBundle.handle.getHeroPosition();
      audio.spatial.setEmitter({
        id: DEMO_HERO_EMITTER_ID,
        transform: { position: heroPos }
      });
      syncBgmPlayback();

      uiRuntime.setFocus({ scope: "game", target: HUD_PANEL_ID, reason: "boot.hud_ready" });
      driver.adapters().camera3D.applyCameraState(camera.getState());
      driver.adapters().renderer.native().flush();

      if (options.loadOnStart) {
        await loadGame(DEMO_SAVE_SLOT_ID);
      }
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

      driver.adapters().audioBackend.pollEvents();
      syncSpatialListenerFromCamera();
      audio.update(deltaMs, lastTimestampMs);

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
    setAnimatorState(state) {
      handleUiAction({ type: "ui.set_animator_state", state });
    },
    triggerAnimatorAction() {
      handleUiAction({ type: "ui.trigger_animator_action" });
    },
    saveGame,
    loadGame,
    getDemoState(): WgpuDemoRuntimeState {
      return {
        ...captureSaveSnapshot(),
        footstepMarkersFired,
        saluteMarkersFired,
        audioSfxTriggered,
        audioMode: resolveAudioMode(),
        saveStatus,
        lastSaveOk,
        lastLoadOk
      };
    },
    dispatchUiAction: handleUiAction,
    getUiSnapshot: buildUiSnapshot,
    async dispose() {
      audio.dispose();
      guardiansBound = false;
      await configured.host.dispose();
    },
    animator: animatorHandle,
    assets: assetManager,
    audio,
    camera,
    driver,
    input: inputRouter,
    saveManager,
    scene: sceneBundle.handle,
    ui: uiRuntime
  };
}
