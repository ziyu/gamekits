import { createAppHost, type AppHost } from "@gamekits/app-host";
import { createAssetManager, type AssetManager } from "@gamekits/asset";
import { worldToScreen, type CameraController, type CameraState2D } from "@gamekits/camera-core";
import type { DataRegistry } from "@gamekits/data";
import type { DevToolsRuntime } from "@gamekits/devtools";
import {
  createNshWgpuHostBridge,
  createWgpu2DSceneRenderer,
  createWgpuDriver,
  type NshWgpuViewportApi,
  type Wgpu2DSceneRenderer,
  type WgpuDraw2DCommand,
  type WgpuGameDriver,
  type WgpuRendererStatus
} from "@gamekits/driver-wgpu";
import { createEventBus } from "@gamekits/event-bus";
import {
  createGasModule,
  createGasTcaDefinitions,
  createGasTraceStore,
  type GasRuntime
} from "@gamekits/gas";
import { createInputRouter, type NormalizedInputEvent } from "@gamekits/input-core";
import { createSaveManager, type SaveManager } from "@gamekits/save";
import { createTcaModule, createTcaTraceStore, mergeTcaDefinitionSets } from "@gamekits/tca";
import type { UiRuntime } from "@gamekits/ui-core";
import { createKootaWorld } from "@gamekits/world-koota";
import { createNshInputSource, type NshInputSource } from "@gamekits/nsh-ui/input";
import { createNshSaveStore, type NshSaveProfileStore } from "@gamekits/nsh-profile/save";
import { prepareWgpuImageAsset } from "@gamekits/nsh-profile/wgpu";
import { createSandboxCameraController } from "../camera";
import {
  createSandboxDataRegistry,
  createSandboxRuntime,
  createSandboxSaveContributor,
  SANDBOX_RENDER_SIZE,
  SANDBOX_SAVE_SLOT_ID,
  type SandboxRuntime,
  type SandboxSnapshot,
  type SandboxTimelineEntry
} from "../game";
import { CAMP_PREVIEW, sampleCampPreview } from "../game/camp-preview";
import { SANDBOX_ASSET_GROUP } from "../game/content/constants";
import { createSandboxTcaDefinitions } from "../game/modules/sandbox-tca-definitions";
import { resolveSandboxSceneClickTarget } from "../scene-hit-test";

export type TinyCampInspectorTab = "actor" | "runtime" | "content" | "rules" | "host";
export type TinyCampTimelineFilter = "all" | "input" | "tca" | "gas" | "renderer" | "runtime";

export type TinyCampSelectionCardState = {
  entityId: string;
  label: string;
  role: string;
  leftPercent: number;
  topPercent: number;
  storage: string;
  building: string;
  task: string;
  isFollowed: boolean;
};

export type TinyCampUiState = {
  running: boolean;
  paused: boolean;
  tick: number;
  elapsedMs: number;
  moduleCount: number;
  systemCount: number;
  entityCount: number;
  actorCount: number;
  nodeCount: number;
  inputAction: string;
  inputScope: string;
  camera: CameraState2D;
  selectedEntityId: string | number | undefined;
  selectedActorId: string | undefined;
  followedEntityId: string | number | undefined;
  selectionCleared: boolean;
  selectionCard: TinyCampSelectionCardState | undefined;
  inspectorTab: TinyCampInspectorTab;
  timelineFilter: TinyCampTimelineFilter;
  saveStatus: string;
  saveStoreKind: string;
  saveDiagnostics: string[];
  previewActive: boolean;
  snapshot: SandboxSnapshot;
  recentTimeline: SandboxTimelineEntry[];
  dataDocuments: Array<{ type: string; id: string; tags: string[] }>;
  hostServices: Array<{ id: string; phase: string; depCount: number }>;
  gpuFormat: string;
};

export type TinyCampParityState = {
  tick: number;
  entities: number;
  actors: number;
  selection: string | null;
  camera: "free" | "follow";
  cameraX: number;
  cameraY: number;
  cameraZoom: number;
  nodes: number;
  preview: boolean;
  tab: TinyCampInspectorTab;
  filter: TinyCampTimelineFilter;
  saveStatus: string;
  saveStoreKind: string;
  objectiveProgress: number;
  tcaTraceCount: number;
  gasTraceCount: number;
  timelineCount: number;
  filteredTimelineCount: number;
  workerBodyTints: number[];
};

export type TinyCampViewportHandle = {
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

export type TinyCampSession = {
  readonly mainViewport: TinyCampViewportHandle;
  readonly previewViewport: TinyCampViewportHandle;
  readonly host: AppHost;
  state(): TinyCampUiState;
  inspect(): TinyCampParityState;
  selectEntity(entityId: string | number, actorId?: string): void;
  clearSelection(): void;
  followEntity(entityId: string | number): void;
  freeCamera(): void;
  resetCamera(): void;
  triggerConfirm(): void;
  setInspectorTab(tab: TinyCampInspectorTab): void;
  setTimelineFilter(filter: TinyCampTimelineFilter): void;
  setPaused(paused: boolean): void;
  save(): Promise<void>;
  load(): Promise<void>;
  listSaves(): Promise<string[]>;
  clickLogicalPoint(x: number, y: number): void;
  advanceFixedTicks(count: number, deltaMs?: number): TinyCampParityState;
  dispose(): Promise<void>;
};

const FIXED_TICK_MS = 1000 / 60;
const CAMERA_PAN_STEP = 14;
const PREVIEW_LOGICAL = CAMP_PREVIEW.viewport;
const PREVIEW_UNIT = 20;
const previewTint = Number.parseInt(CAMP_PREVIEW.cube.color.slice(1), 16);
const PREVIEW_CUBE_RGB = [
  (previewTint >>> 16) / 255,
  ((previewTint >>> 8) & 255) / 255,
  (previewTint & 255) / 255
] as const;

export function createTinyCampSession(options: {
  viewportApi: NshWgpuViewportApi & { liveCount(): number };
  subscribeStatus: (slot: number, listener: (status: WgpuRendererStatus) => void) => () => void;
  uiRuntime: UiRuntime;
  devtools: DevToolsRuntime;
  generation: number;
  onChange: () => void;
  onLifecycleEvent: (kind: "boot" | "start" | "stop" | "dispose", detail: string) => void;
  onFrameSample: (deltaMs: number) => void;
  onFormatChange: (format: string) => void;
  saveNamespace?: string;
}): TinyCampSession {
  const dataRegistry: DataRegistry = createSandboxDataRegistry();
  const cachedDataDocuments = dataRegistry
    .snapshot()
    .documents.slice(0, 10)
    .map((d) => ({ type: d.type, id: d.id, tags: [...d.tags] }));
  const sceneRenderer: Wgpu2DSceneRenderer = createWgpu2DSceneRenderer("sandbox.wgpu.2d");
  const camera: CameraController = createSandboxCameraController(SANDBOX_RENDER_SIZE);
  const initialCameraState = camera.getState();
  const tcaTraceStore = createTcaTraceStore({ limit: 20 });
  const gasTraceStore = createGasTraceStore({ limit: 30 });
  const inputRouter = createInputRouter();

  let gasRuntime: GasRuntime | undefined;
  let sandbox: SandboxRuntime | undefined;
  let saveProfile: NshSaveProfileStore | undefined;
  let saveManager: SaveManager | undefined;
  let mainDriver: WgpuGameDriver | undefined;
  let assets: AssetManager | undefined;
  const loadedTextures = new Set<string>();
  let assetCounts = { assetsLoaded: 0, assetsFailed: 0 };
  let previewDriver: WgpuGameDriver | undefined;
  let mainSlotId = 0;
  let previewSlotId = 0;
  let mainWidth: number = SANDBOX_RENDER_SIZE.width;
  let mainHeight: number = SANDBOX_RENDER_SIZE.height;
  let previewWidth: number = PREVIEW_LOGICAL.width;
  let previewHeight: number = PREVIEW_LOGICAL.height;
  let previewFloorId: string | undefined;
  let previewCubeId: string | undefined;
  let previewSignalId: string | undefined;
  let previewElapsed = 0;
  let previewActive = false;

  let booted = false;
  let disposed = false;
  let paused = false;
  let tickCount = 0;
  let inputAction = "waiting";
  let inputScope = "game";
  let gpuFormat = "pending";
  let selectedEntityId: string | number | undefined;
  let selectedActorId: string | undefined;
  let followedEntityId: string | number | undefined;
  let selectionCleared = false;
  let inspectorTab: TinyCampInspectorTab = "actor";
  let timelineFilter: TinyCampTimelineFilter = "all";
  let saveStatus = "ready";
  const saveDiagnostics: string[] = [];
  const heldKeys = new Set<string>();
  let lastUiNotifyTick = -1;

  const gasModule = createGasModule({
    id: "sandbox.gas",
    dataRegistry,
    traceStore: gasTraceStore,
    onRuntime(rt) {
      gasRuntime = rt;
    }
  });

  const tcaModule = createTcaModule({
    id: "sandbox.tca",
    dataRegistry,
    definitions: mergeTcaDefinitionSets(
      createSandboxTcaDefinitions(),
      createGasTcaDefinitions({ runtime: () => gasRuntime })
    ),
    traceStore: tcaTraceStore
  });

  let simClockMs = 0;
  const eventBus = createEventBus({ clock: () => Math.round(simClockMs) });

  sandbox = createSandboxRuntime({
    seed: "tiny-camp-dev-seed",
    renderer: sceneRenderer,
    renderSize: SANDBOX_RENDER_SIZE,
    world: createKootaWorld(),
    eventBus,
    dataRegistry,
    assetSummary: () => assetCounts,
    modules: [gasModule, tcaModule],
    tcaTraceStore,
    gasTraceStore,
    gasRuntime: () => gasRuntime
  });

  saveProfile = createNshSaveStore({
    namespace: options.saveNamespace ?? "sandbox",
    legacyStoragePrefix: options.saveNamespace === undefined ? "sandbox.tiny-camp.save" : undefined,
    onDiagnostic(diag: { code: string; slotId?: string; message: string }) {
      saveDiagnostics.push(`${diag.code}${diag.slotId ? `:${diag.slotId}` : ""}: ${diag.message}`);
      if (saveDiagnostics.length > 20) saveDiagnostics.shift();
    }
  });
  saveManager = createSaveManager({
    appId: "sandbox",
    gameId: "tiny-camp",
    store: saveProfile.store,
    formatVersion: "1.0.0",
    gameVersion: "0.1.0"
  });
  saveManager.registerContributor(createSandboxSaveContributor(sandbox));
  const legacyStore = saveProfile.legacyStore;
  const legacySaveManager =
    legacyStore &&
    createSaveManager({
      appId: "sandbox",
      gameId: "sandbox",
      store: legacyStore,
      formatVersion: "1.0.0",
      gameVersion: "0.1.0"
    });
  legacySaveManager?.registerContributor(createSandboxSaveContributor(sandbox));
  const readSnapshot = (): SandboxSnapshot =>
    sandbox!.snapshot({
      selectedActorId: selectionCleared ? undefined : selectedActorId,
      selectedEntityId: selectionCleared ? undefined : selectedEntityId,
      defaultSelection: !selectionCleared
    });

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
        id: "sandbox.tiny-camp.host",
        label: "Tiny Camp Host",
        kind: "host",
        snapshot: () => mainHost.snapshot()
      }),
      options.devtools.registerDataSource({
        id: "sandbox.tiny-camp.runtime",
        label: "Tiny Camp Runtime",
        kind: "runtime",
        snapshot: () => {
          const runtime = sandbox?.runtime;
          if (!runtime) return undefined;
          return {
            running: runtime.isRunning(),
            paused,
            clock: runtime.clock.snapshot(),
            modules: runtime.modules.map(({ id }) => id),
            systems: runtime.systems.values().map(({ id }) => id)
          };
        }
      }),
      options.devtools.registerDataSource({
        id: "sandbox.tiny-camp.data",
        label: "Camp Data Registry",
        kind: "data",
        snapshot: () => dataRegistry.snapshot()
      }),
      options.devtools.registerDataSource({
        id: "sandbox.tiny-camp.save",
        label: "Tiny Camp Save",
        kind: "save",
        snapshot: () => saveManager?.snapshot()
      }),
      options.devtools.registerDataSource({
        id: "sandbox.tiny-camp.input",
        label: "Tiny Camp Input",
        kind: "input",
        snapshot: () => ({ activeContexts: inputRouter.activeContexts(), scope: inputScope })
      }),
      options.devtools.registerDataSource({
        id: "sandbox.tiny-camp.driver",
        label: "Tiny Camp wgpu Driver",
        kind: "driver",
        snapshot: () => mainDriver?.snapshot()
      }),
      options.devtools.registerDataSource({
        id: "sandbox.tiny-camp.assets",
        label: "Camp Assets",
        kind: "asset",
        snapshot: () => assets && { assets: assets.assets(), states: assets.states() }
      }),
      options.devtools.registerDataSource({
        id: "camera",
        label: "Tiny Camp Camera",
        kind: "camera",
        snapshot: () => camera.getState()
      }),
      options.devtools.registerDataSource({
        id: "tca",
        label: "TCA Trace",
        kind: "tca",
        snapshot: () => tcaTraceStore.snapshot()
      }),
      options.devtools.registerDataSource({
        id: "gas",
        label: "GAS Runtime",
        kind: "gas",
        snapshot: () => gasRuntime?.snapshot() ?? gasTraceStore.snapshot()
      })
    );
  };

  const applyCameraAndFollow = (deltaMs: number) => {
    if (heldKeys.has("w") || heldKeys.has("up")) {
      followedEntityId = undefined;
      camera.pan(0, -CAMERA_PAN_STEP);
      inputAction = "camera.pan_up";
    }
    if (heldKeys.has("s") || heldKeys.has("down")) {
      followedEntityId = undefined;
      camera.pan(0, CAMERA_PAN_STEP);
      inputAction = "camera.pan_down";
    }
    if (heldKeys.has("a") || heldKeys.has("left")) {
      followedEntityId = undefined;
      camera.pan(-CAMERA_PAN_STEP, 0);
      inputAction = "camera.pan_left";
    }
    if (heldKeys.has("d") || heldKeys.has("right")) {
      followedEntityId = undefined;
      camera.pan(CAMERA_PAN_STEP, 0);
      inputAction = "camera.pan_right";
    }

    if (followedEntityId !== undefined && sandbox) {
      const pos = sandbox.resolveEntityPosition(followedEntityId);
      if (pos) {
        const targetX = (pos.x / 100) * SANDBOX_RENDER_SIZE.width;
        const targetY = (pos.y / 100) * SANDBOX_RENDER_SIZE.height;
        const cur = camera.getState();
        const alpha = 1 - Math.exp(-Math.min(80, deltaMs) * 0.012);
        const dx = (targetX - cur.x) * alpha;
        const dy = (targetY - cur.y) * alpha;
        if (Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1) {
          camera.pan(dx, dy);
        }
      }
    }
  };

  const buildCampBackdropCommands = (): WgpuDraw2DCommand[] => {
    const cmds: WgpuDraw2DCommand[] = [
      {
        op: "rect",
        x: 16,
        y: 16,
        w: SANDBOX_RENDER_SIZE.width - 32,
        h: SANDBOX_RENDER_SIZE.height - 32,
        fill: [0.068, 0.102, 0.125, 0.94],
        stroke: [0.22, 0.36, 0.42, 0.55],
        strokeWidth: 1.5,
        rounding: 14
      }
    ];
    for (let x = 80; x < SANDBOX_RENDER_SIZE.width; x += 80) {
      cmds.push({
        op: "line",
        x1: x,
        y1: 20,
        x2: x,
        y2: SANDBOX_RENDER_SIZE.height - 20,
        color: [0.16, 0.25, 0.3, 0.32],
        width: 1
      });
    }
    for (let y = 65; y < SANDBOX_RENDER_SIZE.height; y += 65) {
      cmds.push({
        op: "line",
        x1: 20,
        y1: y,
        x2: SANDBOX_RENDER_SIZE.width - 20,
        y2: y,
        color: [0.16, 0.25, 0.3, 0.32],
        width: 1
      });
    }
    return cmds;
  };

  const buildSelectionReticleCommands = (snap: SandboxSnapshot): WgpuDraw2DCommand[] => {
    const selId = selectionCleared ? undefined : (selectedEntityId ?? snap.selected?.entityId);
    const entity = snap.entities.find((e) => e.id === selId);
    if (!entity) return [];
    const wx = (entity.x / 100) * SANDBOX_RENDER_SIZE.width;
    const wy = (entity.y / 100) * SANDBOX_RENDER_SIZE.height;
    const radius = entity.role === "campfire" ? 42 : entity.role === "worker" ? 24 : 33;
    return [
      {
        op: "circle",
        x: wx,
        y: wy,
        radius,
        stroke: [0.46, 0.88, 0.72, 0.92],
        strokeWidth: 2
      },
      {
        op: "text",
        x: wx - 28,
        y: wy - radius - 14,
        text: (entity.label ?? entity.objectId ?? String(entity.id)).toUpperCase(),
        size: 10,
        color: [0.92, 0.96, 0.98, 0.95]
      }
    ];
  };

  const submitMainFrame = () => {
    if (!mainDriver) return;
    const camState = camera.getState();
    const snap = readSnapshot();
    const list = sceneRenderer.native().buildDrawList2D(
      {
        x: camState.x,
        y: camState.y,
        zoom: camState.zoom,
        viewport: SANDBOX_RENDER_SIZE
      },
      {
        backgroundColor: [0.047, 0.072, 0.094, 1.0],
        isTextureLoaded: (id) => loadedTextures.has(id),
        beforeCommands: buildCampBackdropCommands(),
        afterCommands: buildSelectionReticleCommands(snap)
      }
    );
    mainDriver.adapters().renderer.native().submitDrawList2d(list);
  };

  const submitPreviewFrame = (deltaMs: number) => {
    if (!previewDriver || !previewCubeId || !previewSignalId) return;
    previewElapsed += deltaMs;
    const frame = sampleCampPreview(previewElapsed);
    const native = previewDriver.adapters().renderer.native();
    native.applyObjectState(previewCubeId, {
      rotation: frame.cubeRotation,
      color: [...PREVIEW_CUBE_RGB, frame.cubeOpacity]
    });
    native.applyObjectState(previewSignalId, {
      position: {
        x: frame.signalPosition.x / PREVIEW_UNIT,
        y: frame.signalPosition.y / PREVIEW_UNIT,
        z: frame.signalPosition.z / PREVIEW_UNIT
      },
      rotation: frame.signalRotation
    });
    previewDriver.adapters().camera3D.applyCameraState({
      mode: "free",
      position: { x: 0, y: 1.4, z: 6.4 },
      target: { x: 0.4, y: 0.2, z: 0 },
      up: { x: 0, y: 1, z: 0 },
      projection: { kind: "perspective", fovDegrees: 44, near: 0.1, far: 60 },
      zoom: 1,
      viewport: { width: previewWidth, height: previewHeight }
    });
    native.flush();
  };

  const clickLogicalPoint = (x: number, y: number) => {
    const snap = readSnapshot();
    const target = resolveSandboxSceneClickTarget(snap, { x, y }, camera.getState());
    if (target) {
      selectedEntityId = target.entityId;
      selectedActorId = target.actorId;
      selectionCleared = false;
      inputAction = `scene.click:${target.entityId}`;
    } else {
      selectedEntityId = undefined;
      selectedActorId = undefined;
      followedEntityId = undefined;
      selectionCleared = true;
      inputAction = "scene.click:blank";
    }
    sandbox?.runtime.eventBus.emit(
      "input.action",
      {
        actionId: "scene.click",
        phase: "pressed",
        source: "nsh.viewport",
        input: { x, y }
      },
      "sandbox.input"
    );
    options.onChange();
  };

  const triggerConfirm = () => {
    inputAction = "confirm";
    sandbox?.runtime.eventBus.emit(
      "input.action",
      {
        actionId: "confirm",
        phase: "pressed",
        source: "sandbox.ui",
        actorId: selectedActorId ?? readSnapshot().selected?.actorId
      },
      "sandbox.input"
    );
    options.devtools.pushTrace({
      kind: "input",
      source: "sandbox.tiny-camp",
      label: "confirm",
      severity: "info"
    });
    options.onChange();
  };

  const inputSource = createNshInputSource({
    scope: "game",
    viewportTransform: {
      viewWidth: SANDBOX_RENDER_SIZE.width,
      viewHeight: SANDBOX_RENDER_SIZE.height,
      logicalWidth: SANDBOX_RENDER_SIZE.width,
      logicalHeight: SANDBOX_RENDER_SIZE.height
    },
    onInput(event: NormalizedInputEvent) {
      inputRouter.handle(event);
      if (event.device === "mouse" && event.phase === "scrolled" && event.wheelDelta) {
        const dir = event.wheelDelta < 0 ? 1 : -1;
        camera.zoom(
          dir,
          event.x !== undefined && event.y !== undefined ? { x: event.x, y: event.y } : undefined
        );
        inputAction = dir > 0 ? "camera.zoom_in" : "camera.zoom_out";
        options.onChange();
      } else if (
        (event.device === "mouse" || event.device === "touch") &&
        event.phase === "pressed" &&
        event.x !== undefined &&
        event.y !== undefined
      ) {
        clickLogicalPoint(event.x, event.y);
      }
    }
  });

  const stepOneTick = (deltaMs: number) => {
    simClockMs += deltaMs;
    tickCount += 1;
    applyCameraAndFollow(deltaMs);
    sandbox?.runtime.tick(deltaMs);
    submitMainFrame();
    submitPreviewFrame(deltaMs);
  };

  const mainHost = createAppHost({
    id: "sandbox.tiny-camp",
    services: [
      {
        key: { id: "sandbox.tiny-camp.session" },
        service: { sceneId: "tiny-camp" },
        lifecycle: {
          id: "sandbox.tiny-camp.session",
          async boot() {
            if (booted) return;
            booted = true;
            options.onLifecycleEvent("boot", `#${options.generation} tiny-camp:boot`);
            registerDevToolsSources();
            await sceneRenderer.boot({
              width: SANDBOX_RENDER_SIZE.width,
              height: SANDBOX_RENDER_SIZE.height,
              onDiagnostic(event: {
                type: string;
                payload: Record<string, unknown>;
                source?: string;
              }) {
                sandbox?.runtime.eventBus.emit(
                  event.type,
                  event.payload,
                  event.source ?? "renderer"
                );
              }
            });
            const bridge = createNshWgpuHostBridge(options.viewportApi, mainSlotId);
            mainDriver = createWgpuDriver({ id: "wgpu.tiny-camp", bridge });
            await mainDriver.boot({ width: mainWidth, height: mainHeight });
            const loader = mainDriver.adapters().assetLoader;
            assets = createAssetManager({
              adapter: {
                id: loader.id,
                supports(asset) {
                  return (
                    loader.supports(asset) ||
                    (asset.type === "image" &&
                      asset.source.type === "url" &&
                      asset.source.url.startsWith("data:image/svg+xml,"))
                  );
                },
                async load(asset, loadOptions) {
                  await loader.load(await prepareWgpuImageAsset(asset), loadOptions);
                },
                unload: (asset) => loader.unload?.(asset)
              },
              onDiagnostic(event) {
                sandbox?.runtime.eventBus.emit(event.type, event.payload, event.source);
              }
            });
            assets.registerFromDataRegistry(dataRegistry);
            const states = await assets.loadGroup(SANDBOX_ASSET_GROUP);
            for (const asset of states) {
              if (asset.status === "loaded") loadedTextures.add(asset.id);
            }
            assetCounts = {
              assetsLoaded: loadedTextures.size,
              assetsFailed: states.filter((asset) => asset.status === "failed").length
            };
            inputSource.start();
            options.onChange();
          },
          start() {
            options.onLifecycleEvent("start", `#${options.generation} tiny-camp:start`);
            mainDriver?.start?.();
            sandbox?.runtime.start();
            stepOneTick(FIXED_TICK_MS);
            options.onChange();
          },
          tick(_ctx: unknown, frame: { delta: number }) {
            if (paused) return;
            const deltaMs = frame.delta > 0 ? Math.min(frame.delta, 50) : FIXED_TICK_MS;
            const fh = options.devtools.startProfilerFrame({
              deltaMs,
              source: "sandbox.tiny-camp",
              tick: tickCount + 1
            });
            options.onFrameSample(deltaMs);
            stepOneTick(deltaMs);
            options.devtools.endProfilerFrame(fh);
            if (tickCount === 1 || tickCount - lastUiNotifyTick >= 12) {
              lastUiNotifyTick = tickCount;
              options.onChange();
            }
          },
          stop() {
            options.onLifecycleEvent("stop", `#${options.generation} tiny-camp:stop`);
            sandbox?.runtime.stop();
            mainDriver?.stop?.();
          },
          async dispose() {
            if (disposed) return;
            disposed = true;
            unregisterDevToolsSources();
            options.onLifecycleEvent("dispose", `#${options.generation} tiny-camp:dispose`);
            heldKeys.clear();
            inputSource.destroy();
            sandbox?.runtime.dispose();
            sceneRenderer.destroy();
            await assets?.dispose();
            loadedTextures.clear();
            mainDriver?.dispose();
            mainDriver = undefined;
            await saveProfile?.close();
            if (mainSlotId > 0) {
              options.viewportApi.close(mainSlotId);
              mainSlotId = 0;
            }
            options.onChange();
          }
        }
      }
    ]
  });

  let previewBooted = false;
  const previewHost = createAppHost({
    id: "sandbox.tiny-camp.preview",
    services: [
      {
        key: { id: "sandbox.tiny-camp.preview-service" },
        service: { sceneId: "tiny-camp.preview" },
        lifecycle: {
          id: "sandbox.tiny-camp.preview-service",
          async boot() {
            if (previewBooted) return;
            previewBooted = true;
            const bridge = createNshWgpuHostBridge(options.viewportApi, previewSlotId);
            previewDriver = createWgpuDriver({ id: "wgpu.tiny-camp.preview", bridge });
            await previewDriver.boot({ width: previewWidth, height: previewHeight });
            const renderer = previewDriver.adapters().renderer;
            renderer.native().setLighting({
              clear: [0.067, 0.082, 0.075, 1.0],
              keyDirection: [0.42, 0.55, 0.72, 0],
              fillDirection: [-0.45, 0.35, -0.5, 0],
              keyColor: [0.95, 0.93, 0.91, 1.8],
              fillColor: [0.55, 0.84, 0.64, 0.85],
              sky: [0.16, 0.24, 0.22, 1.0],
              ground: [0.08, 0.12, 0.1, 1.0],
              fog: [0.067, 0.082, 0.075, 1.0],
              fogRange: [24, 60, 0, 0]
            });
            const { floor, cube, signal } = CAMP_PREVIEW;
            const cubeSize = cube.size / PREVIEW_UNIT;
            const signalSize = (signal.size * signal.scale) / PREVIEW_UNIT;
            previewFloorId = renderer.createObject({
              id: "sandbox.preview.floor",
              type: "plane",
              transform: {
                position: {
                  x: floor.position.x / PREVIEW_UNIT,
                  y: floor.position.y / PREVIEW_UNIT,
                  z: floor.position.z / PREVIEW_UNIT
                },
                rotation: { x: floor.tilt + Math.PI / 2 },
                scale: {
                  x: (floor.size * floor.scale.x) / PREVIEW_UNIT,
                  y: 0.16,
                  z: (floor.size * floor.scale.y) / PREVIEW_UNIT
                }
              },
              props: { color: floor.color, opacity: floor.opacity }
            });
            previewCubeId = renderer.createObject({
              id: "sandbox.preview.cube",
              type: "cube",
              transform: {
                position: cube.position,
                rotation: cube.rotation,
                scale: { x: cubeSize, y: cubeSize, z: cubeSize }
              },
              props: { color: cube.color, emissive: 0.18, opacity: cube.opacity }
            });
            previewSignalId = renderer.createObject({
              id: "sandbox.preview.signal",
              type: "cube",
              transform: {
                position: {
                  x: signal.position.x / PREVIEW_UNIT,
                  y: signal.position.y / PREVIEW_UNIT,
                  z: signal.position.z / PREVIEW_UNIT
                },
                rotation: signal.rotation,
                scale: { x: signalSize, y: signalSize, z: signalSize }
              },
              props: { color: signal.color, emissive: 0.28 }
            });
            previewActive = true;
            submitPreviewFrame(0);
            options.onChange();
          },
          start() {
            previewDriver?.start?.();
          },
          tick(_ctx: unknown, frame: { delta: number }) {
            if (!paused && previewActive) {
              submitPreviewFrame(frame.delta > 0 ? Math.min(frame.delta, 50) : FIXED_TICK_MS);
            }
          },
          stop() {
            previewDriver?.stop?.();
          },
          dispose() {
            previewActive = false;
            if (previewFloorId && previewDriver) {
              previewDriver.adapters().renderer.destroyObject(previewFloorId);
              previewFloorId = undefined;
            }
            if (previewCubeId && previewDriver) {
              previewDriver.adapters().renderer.destroyObject(previewCubeId);
              previewCubeId = undefined;
            }
            if (previewSignalId && previewDriver) {
              previewDriver.adapters().renderer.destroyObject(previewSignalId);
              previewSignalId = undefined;
            }
            previewDriver?.dispose();
            previewDriver = undefined;
            if (previewSlotId > 0) {
              options.viewportApi.close(previewSlotId);
              previewSlotId = 0;
            }
          }
        }
      }
    ]
  });

  const noopInputSink = createNshInputSource({ scope: "none", onInput: () => {} }).sink;

  const mainViewport: TinyCampViewportHandle = {
    host: mainHost,
    uiRuntime: options.uiRuntime,
    inputSink: inputSource.sink,
    logicalSize: { width: SANDBOX_RENDER_SIZE.width, height: SANDBOX_RENDER_SIZE.height },
    open() {
      mainSlotId = options.viewportApi.open();
      options.onChange();
      return mainSlotId;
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
      if (slot > 0 && slot === mainSlotId) {
        options.viewportApi.close(slot);
        mainSlotId = 0;
        options.onChange();
      }
    },
    focus(scope: "none" | "game") {
      inputScope = scope;
      if (scope === "none") heldKeys.clear();
      options.onChange();
    },
    key(key: string, down: boolean) {
      const k = key.toLowerCase();
      if (down) {
        heldKeys.add(k);
        if (k === "enter" || k === "space" || k === " ") {
          triggerConfirm();
        }
      } else {
        heldKeys.delete(k);
      }
    },
    pick() {},
    resize(width: number, height: number) {
      mainWidth = Math.max(1, Math.round(width));
      mainHeight = Math.max(1, Math.round(height));
      mainDriver?.adapters().renderer.resize(mainWidth, mainHeight);
    },
    subscribeStatus: options.subscribeStatus
  };

  const previewViewport: TinyCampViewportHandle = {
    host: previewHost,
    uiRuntime: options.uiRuntime,
    inputSink: noopInputSink,
    logicalSize: { width: PREVIEW_LOGICAL.width, height: PREVIEW_LOGICAL.height },
    open() {
      previewSlotId = options.viewportApi.open();
      options.onChange();
      return previewSlotId;
    },
    present() {},
    close(slot: number) {
      if (slot > 0 && slot === previewSlotId) {
        options.viewportApi.close(slot);
        previewSlotId = 0;
        options.onChange();
      }
    },
    focus() {},
    key() {},
    pick() {},
    resize(width: number, height: number) {
      previewWidth = Math.max(1, Math.round(width));
      previewHeight = Math.max(1, Math.round(height));
      previewDriver?.adapters().renderer.resize(previewWidth, previewHeight);
    },
    subscribeStatus: options.subscribeStatus
  };

  const buildSelectionCard = (snap: SandboxSnapshot): TinyCampSelectionCardState | undefined => {
    if (selectionCleared) return undefined;
    const selId = selectedEntityId ?? snap.selected?.entityId;
    const entity = snap.entities.find((e) => e.id === selId);
    if (!entity) return undefined;
    const livePos = sandbox?.resolveEntityPosition(entity.id);
    const camState = camera.getState();
    const screen = worldToScreen(camState, {
      x: ((livePos?.x ?? entity.x) / 100) * SANDBOX_RENDER_SIZE.width,
      y: ((livePos?.y ?? entity.y) / 100) * SANDBOX_RENDER_SIZE.height
    });
    const leftPercent = Math.max(8, Math.min(72, (screen.x / SANDBOX_RENDER_SIZE.width) * 100));
    const topPercent = Math.max(10, Math.min(72, (screen.y / SANDBOX_RENDER_SIZE.height) * 100));
    const storage =
      entity.capacity !== undefined
        ? `${Math.round(entity.resource ?? 0)}/${entity.capacity} res${entity.materials !== undefined ? ` · ${Math.round(entity.materials)} mat` : ""}`
        : "none";
    const building = entity.building
      ? `${entity.building.mode} · hp ${Math.round(entity.building.health)} · heat ${Math.round(entity.building.heat)}`
      : "n/a";
    const task = entity.task
      ? `${entity.task} · cargo ${Math.round(entity.cargo ?? 0)} · bat ${Math.round(entity.battery ?? 0)}%`
      : "idle";
    return {
      entityId: String(entity.id),
      label: entity.label ?? entity.objectId ?? String(entity.id),
      role: entity.role ?? "object",
      leftPercent,
      topPercent,
      storage,
      building,
      task,
      isFollowed: followedEntityId === entity.id
    };
  };

  const inspect = (): TinyCampParityState => {
    const snap = readSnapshot();
    const camState = camera.getState();
    const allTimeline = snap.timeline;
    const filteredTimeline =
      timelineFilter === "all" ? allTimeline : allTimeline.filter((e) => e.kind === timelineFilter);
    const workerRenderIds = new Set(
      snap.entities
        .filter((e) => e.role === "worker" && typeof e.renderObjectId === "string")
        .map((e) => e.renderObjectId!)
    );
    const workerBodyTints = sceneRenderer
      .native()
      .inspectNodes()
      .filter(
        (n: { objectId: string; path: string }) =>
          workerRenderIds.has(n.objectId) && n.path === "body"
      )
      .map((n: { tint: number }) => n.tint);
    const activeSelection = selectionCleared
      ? null
      : (selectedEntityId ?? snap.selected?.entityId ?? null);
    return {
      tick: snap.clock.ticks,
      entities: snap.entities.length,
      actors: snap.gasActors.length,
      selection: activeSelection === null ? null : String(activeSelection),
      camera: followedEntityId !== undefined ? "follow" : "free",
      cameraX: Math.round(camState.x * 100) / 100,
      cameraY: Math.round(camState.y * 100) / 100,
      cameraZoom: Math.round(camState.zoom * 1000) / 1000,
      nodes: sceneRenderer.native().nodeCount(),
      preview: previewActive,
      tab: inspectorTab,
      filter: timelineFilter,
      saveStatus,
      saveStoreKind: saveProfile?.kind ?? "none",
      objectiveProgress: Math.round(snap.objective.progress),
      tcaTraceCount: snap.tcaTraces.length,
      gasTraceCount: snap.gasTraces.length,
      timelineCount: allTimeline.length,
      filteredTimelineCount: filteredTimeline.length,
      workerBodyTints
    };
  };

  const state = (): TinyCampUiState => {
    const snap = readSnapshot();
    const filteredTimeline =
      timelineFilter === "all"
        ? snap.timeline
        : snap.timeline.filter((e) => e.kind === timelineFilter);
    const hostSnap = mainHost.snapshot();
    return {
      running: sandbox?.runtime.isRunning() ?? false,
      paused,
      tick: snap.clock.ticks,
      elapsedMs: Math.round(snap.clock.elapsed),
      moduleCount: snap.moduleSummary.length,
      systemCount: sandbox?.runtime.systems.values().length ?? 0,
      entityCount: snap.entities.length,
      actorCount: snap.gasActors.length,
      nodeCount: sceneRenderer.native().nodeCount(),
      inputAction,
      inputScope,
      camera: {
        ...camera.getState(),
        mode: followedEntityId !== undefined ? "follow" : "free"
      },
      selectedEntityId: selectionCleared
        ? undefined
        : (selectedEntityId ?? snap.selected?.entityId),
      selectedActorId: selectionCleared ? undefined : (selectedActorId ?? snap.selected?.actorId),
      followedEntityId,
      selectionCleared,
      selectionCard: buildSelectionCard(snap),
      inspectorTab,
      timelineFilter,
      saveStatus,
      saveStoreKind: saveProfile?.kind ?? "none",
      saveDiagnostics: [...saveDiagnostics],
      previewActive,
      snapshot: snap,
      recentTimeline: filteredTimeline.slice().reverse().slice(0, 18),
      dataDocuments: cachedDataDocuments,
      hostServices: hostSnap.services.map((s) => ({
        id: s.id,
        phase: s.phase,
        depCount: s.dependencies.length
      })),
      gpuFormat
    };
  };

  return {
    mainViewport,
    previewViewport,
    host: mainHost,
    state,
    inspect,
    selectEntity(entityId, actorId) {
      selectedEntityId = entityId;
      selectedActorId = actorId ?? readSnapshot().entities.find((e) => e.id === entityId)?.actorId;
      selectionCleared = false;
      options.onChange();
    },
    clearSelection() {
      selectedEntityId = undefined;
      selectedActorId = undefined;
      followedEntityId = undefined;
      selectionCleared = true;
      options.onChange();
    },
    followEntity(entityId) {
      followedEntityId = entityId;
      selectedEntityId = entityId;
      selectionCleared = false;
      const pos = sandbox?.resolveEntityPosition(entityId);
      if (pos) {
        camera.follow(entityId);
      }
      options.onChange();
    },
    freeCamera() {
      followedEntityId = undefined;
      camera.stopFollow();
      options.onChange();
    },
    resetCamera() {
      followedEntityId = undefined;
      camera.stopFollow();
      camera.setState(initialCameraState);
      submitMainFrame();
      options.onChange();
    },
    triggerConfirm,
    setInspectorTab(tab) {
      inspectorTab = tab;
      options.onChange();
    },
    setTimelineFilter(filter) {
      timelineFilter = filter;
      options.onChange();
    },
    setPaused(next) {
      paused = next;
      options.onChange();
    },
    async save() {
      if (!sandbox || !saveManager) {
        saveStatus = "save unavailable";
        options.onChange();
        return;
      }
      saveStatus = "saving...";
      options.onChange();
      try {
        const clock = sandbox.runtime.clock.snapshot();
        await saveManager.save(SANDBOX_SAVE_SLOT_ID, {
          runtime: {
            seed: "tiny-camp-dev-seed",
            clock: { ticks: clock.ticks, elapsed: clock.elapsed }
          },
          metadata: {
            label: "Tiny Camp Local",
            description: "Sandbox local save",
            playtimeMs: clock.elapsed,
            tags: ["sandbox", "tiny-camp"]
          }
        });
        sandbox.runtime.eventBus.emit("sandbox.save_completed", {}, "sandbox.ui");
        saveStatus = `saved tick ${clock.ticks}`;
      } catch (err) {
        saveStatus = `save failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      options.onChange();
    },
    async load() {
      if (!sandbox || !saveManager) {
        saveStatus = "load unavailable";
        options.onChange();
        return;
      }
      saveStatus = "loading...";
      options.onChange();
      try {
        const wasRunning = sandbox.runtime.isRunning();
        const useLegacy =
          legacySaveManager &&
          !(await saveProfile?.store.exists(SANDBOX_SAVE_SLOT_ID)) &&
          (await legacyStore?.exists(SANDBOX_SAVE_SLOT_ID));
        const result = await (useLegacy ? legacySaveManager : saveManager).load(
          SANDBOX_SAVE_SLOT_ID
        );
        sandbox.runtime.clock.restore({
          elapsed: result.envelope.payload.runtime.clock.elapsed,
          ticks: result.envelope.payload.runtime.clock.ticks,
          running: wasRunning
        });
        sandbox.runtime.eventBus.emit(
          "sandbox.load_completed",
          { migrated: result.migrated, ticks: result.envelope.payload.runtime.clock.ticks },
          "sandbox.ui"
        );
        selectedActorId = undefined;
        selectedEntityId = undefined;
        followedEntityId = undefined;
        selectionCleared = true;
        camera.stopFollow();
        saveStatus = `loaded ${result.envelope.slot.label ?? result.slotId} · tick ${result.envelope.payload.runtime.clock.ticks}`;
      } catch (err) {
        saveStatus = `load failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      options.onChange();
    },
    async listSaves() {
      if (!saveManager) return [];
      const slots = await saveManager.list();
      return slots.map((s) => s.id);
    },
    clickLogicalPoint,
    advanceFixedTicks(count: number, deltaMs = FIXED_TICK_MS) {
      for (let i = 0; i < count; i += 1) {
        stepOneTick(deltaMs);
      }
      options.onChange();
      return inspect();
    },
    async dispose() {
      await previewHost.dispose();
      await mainHost.dispose();
    }
  };
}
