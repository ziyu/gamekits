import { createAppHost } from "@gamekits/app-host";
import { createAssetManager, type AssetManager } from "@gamekits/asset";
import type { CameraController } from "@gamekits/camera-core";
import type { DataRegistry } from "@gamekits/data";
import {
  createNshWgpuHostBridge,
  createWgpu2DSceneRenderer,
  createWgpuDriver,
  type Wgpu2DSceneRenderer,
  type WgpuGameDriver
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
import { createKootaWorld } from "@gamekits/world-koota";
import { createNshInputSource } from "@gamekits/nsh-ui/input";
import { createNshSaveStore, type NshSaveProfileStore } from "@gamekits/nsh-profile/save";
import { prepareWgpuImageAsset } from "@gamekits/nsh-profile/wgpu";
import { createSandboxCameraController } from "../../camera";
import {
  createSandboxDataRegistry,
  createSandboxRuntime,
  createSandboxSaveContributor,
  SANDBOX_RENDER_SIZE,
  SANDBOX_SAVE_SLOT_ID,
  type SandboxRuntime,
  type SandboxSnapshot
} from "./game";
import { SANDBOX_ASSET_GROUP } from "./game/content/constants";
import { createSandboxTcaDefinitions } from "./game/modules/sandbox-tca-definitions";
import { resolveSandboxSceneClickTarget } from "../../scene-hit-test";

import type {
  TinyCampSession,
  TinyCampInspectorTab,
  TinyCampTimelineFilter,
  TinyCampSessionOptions,
  TinyCampViewportHandle,
  TinyCampUiState,
  TinyCampParityState
} from "./session-types";
import { createCampPreview } from "./preview";
import { buildSelectionCard, buildSelectionReticleCommands, campBackdrop } from "./drawing";
const FIXED_TICK_MS = 1000 / 60;
const CAMERA_PAN_STEP = 14;
export function createTinyCampSession(options: TinyCampSessionOptions): TinyCampSession {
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
  let mainSlotId = 0;
  let mainWidth: number = SANDBOX_RENDER_SIZE.width;
  let mainHeight: number = SANDBOX_RENDER_SIZE.height;

  let booted = false;
  let disposed = false;
  let paused = false;
  const preview = createCampPreview(options, () => paused, FIXED_TICK_MS);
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

  const selectedId = (snap: SandboxSnapshot) =>
    selectionCleared ? undefined : (selectedEntityId ?? snap.selected?.entityId);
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
        beforeCommands: campBackdrop,
        afterCommands: buildSelectionReticleCommands(snap, selectedId(snap))
      }
    );
    mainDriver.adapters().renderer.native().submitDrawList2d(list);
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
    preview.submitPreviewFrame(deltaMs);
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
      preview: preview.active(),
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
      selectionCard: buildSelectionCard(snap, selectedId(snap), followedEntityId, sandbox, camera),
      inspectorTab,
      timelineFilter,
      saveStatus,
      saveStoreKind: saveProfile?.kind ?? "none",
      saveDiagnostics: [...saveDiagnostics],
      previewActive: preview.active(),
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
    previewViewport: preview.viewport,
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
    isPaused: () => paused,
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
      await preview.viewport.host.dispose();
      await mainHost.dispose();
    }
  };
}
