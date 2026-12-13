import { createAppHost, type AppHost } from "@gamekits/app-host";
import {
  createDevToolsRuntime,
  type DevToolsDataSourceKind,
  type DevToolsRuntime
} from "@gamekits/devtools";
import {
  createNshWgpuHostBridge,
  createWgpuDriver,
  type NshWgpuViewportApi,
  type WgpuDrawList2D,
  type WgpuGameDriver,
  type WgpuRendererStatus
} from "@gamekits/driver-wgpu";
import { createEventBus } from "@gamekits/event-bus";
import { createGame } from "@gamekits/game-runtime";
import { createInputRouter, type NormalizedInputEvent } from "@gamekits/input-core";
import { createNshPlatform, type NshPlatformRuntime } from "@gamekits/platform-nsh";
import { createUiRuntime, type UiRuntime } from "@gamekits/ui-core";
import { createKootaWorld } from "@gamekits/world-koota";
import { createNshInputSource, type NshInputSource } from "@gamekits/nsh-ui/input";
import {
  DEFAULT_SANDBOX_NSH_SCENE_ID,
  requireSandboxNshScene,
  SANDBOX_NSH_SCENES,
  type SandboxNshSceneId,
  type SandboxSceneShellMeta
} from "./scene-catalog";
import {
  createTinyCampSession,
  type TinyCampInspectorTab,
  type TinyCampParityState,
  type TinyCampSession,
  type TinyCampTimelineFilter,
  type TinyCampUiState
} from "./tiny-camp-session";
import {
  CHARACTER_CONTROLLER_LAB_STATIONS,
  createCharacterControllerLabSession,
  type CharacterControllerLabParityState,
  type CharacterControllerLabSession,
  type CharacterControllerLabUiState
} from "./character-controller-lab-session";
export { replayW1NshPlatformRides } from "./w1-platform-replay.nsh";
export { runBlackglass } from "../../../../fixtures/nsh-conformance/probes/blackglass";
export {
  replayAiLabOnNsh,
  replayNavigationLabOnNsh,
  replayProjectileLabOnNsh
} from "./w3-labs-parity";
export { createAiLabAppSession } from "../scenes/ai-lab/app-session";
export { AI_LAB_STRESS_MAX_OPTIONS } from "../scenes/ai-lab/stress-test";
export {
  activityBubbleLabel,
  behaviorPhaseLabel,
  behaviorStatusLabel,
  decisionExplanation,
  formatClock,
  formatEventTime,
  friendlyFact,
  formatFact,
  periodKey,
  resourceLabel,
  speciesLabel,
  stressStatusLabel
} from "../scenes/ai-lab/presentation";
export { exportTextFile } from "@gamekits/nsh-profile/text-export";
export { createNavigationLabAppSession } from "../scenes/navigation-lab/app-session";
export { NAVIGATION_LAB_DEBUG_LAYERS } from "../scenes/navigation-lab/backends";
export { drawNavigationMap, navigationLabMapPoint } from "../scenes/navigation-lab/canvas";
export { NAVIGATION_LAB_UNITS } from "../scenes/navigation-lab/scenario";
export { listNavigationLabScenarioProviders } from "../scenes/navigation-lab/scenarios";
export { MULTIPLAYER_PROJECTILE_WEAPONS } from "../scenes/multiplayer-projectile-lab/arsenal";
export {
  describeCorrection,
  drawProjectileBattlefield,
  formatBytes,
  projectileBattlefieldPoint
} from "../scenes/multiplayer-projectile-lab/drawing";
export { openProjectileLab } from "./projectile-lab-session";
export {
  ACTIONS,
  ACTOR_ROWS,
  describeResult as describeCombatRangeResult
} from "../scenes/combat/presentation";
export { drawRange as drawCombatRange } from "../scenes/combat/drawing";
export { openCombatLab } from "./lab-session";
export { openAnimatorLab } from "./animator-lab-session";
export { openAudioLab } from "./audio-lab-session";
export { AUDIO_LAB_MUSIC_PROGRAMS } from "../scenes/audio-lab/audio-catalog";
export {
  createAudioLabUiStore,
  diagnosticDetail,
  shortTrackName,
  speakerName,
  subtitleFor
} from "../scenes/audio-lab/console-state";
export {
  AUDIO_LAB_DISTANCE_CALIBRATION_POINTS,
  AUDIO_LAB_DISTANCE_OWNER_ID,
  AUDIO_LAB_DISTANCE_SPATIAL,
  AUDIO_LAB_FIELD_EXTENT_METERS,
  AUDIO_LAB_FIELD_OWNER_ID,
  AUDIO_LAB_PAN_OWNER_ID,
  audioGainToDecibels,
  audioLabDistanceGain,
  audioLabSpatialMetrics,
  clampAudioLabSpatialPoint
} from "../scenes/audio-lab/spatial-calibration";

export {
  CHARACTER_CONTROLLER_LAB_STATIONS,
  DEFAULT_SANDBOX_NSH_SCENE_ID,
  requireSandboxNshScene,
  SANDBOX_NSH_SCENES,
  type CharacterControllerLabParityState,
  type CharacterControllerLabSession,
  type CharacterControllerLabUiState,
  type SandboxNshSceneId,
  type SandboxSceneShellMeta,
  type TinyCampInspectorTab,
  type TinyCampParityState,
  type TinyCampSession,
  type TinyCampTimelineFilter,
  type TinyCampUiState
};
export type ShellLifecycleCounters = {
  bootCount: number;
  startCount: number;
  stopCount: number;
  disposeCount: number;
  activeSessions: number;
  liveViewportSlots: number;
  generation: number;
  tickCount: number;
  pickCount: number;
  inputCount: number;
  p50FrameMs: number;
  p95FrameMs: number;
  renderMode: "2d" | "3d";
  paused: boolean;
  simSpeed: number;
  showGrid: boolean;
  lastInput: string;
  focusScope: string;
  gpuFormat: string;
  lifecycleLog: string[];
  recentEvents: string[];
};

export type SandboxSceneSessionHandle = {
  readonly kind: "tiny-camp" | "character-controller-lab" | "shell";
  readonly sessionKey: string;
  readonly scene: SandboxSceneShellMeta;
  readonly host: AppHost;
  readonly uiRuntime: UiRuntime;
  readonly devtools: DevToolsRuntime;
  readonly inputSink: NshInputSource["sink"];
  readonly logicalSize: { width: number; height: number };
  readonly tinyCamp?: TinyCampSession;
  readonly characterLab?: CharacterControllerLabSession;
  open(): number;
  present(slot: number): void;
  close(slot: number): void;
  focus(scope: "none" | "game"): void;
  key(key: string, down: boolean): void;
  pick(x: number, y: number): void;
  resize(width: number, height: number): void;
  subscribeStatus(slot: number, listener: (status: WgpuRendererStatus) => void): () => void;
};
export type SandboxShellController = {
  readonly uiRuntime: UiRuntime;
  readonly devtools: DevToolsRuntime;
  createSceneSession(sceneId: SandboxNshSceneId): SandboxSceneSessionHandle;
  activeTinyCamp(): TinyCampSession | undefined;
  activeCharacterLab(): CharacterControllerLabSession | undefined;
  readonly platform: NshPlatformRuntime;
  labLifecycle(sceneId: SandboxNshSceneId, event: "boot" | "start" | "stop" | "dispose"): void;
  setRenderMode(mode: "2d" | "3d"): void;
  setPaused(paused: boolean): void;
  setSimSpeed(speed: number): void;
  setShowGrid(show: boolean): void;
  resetActiveScene(): void;
  counters(): ShellLifecycleCounters;
};
const STANDARD_DEVTOOLS_PANELS: ReadonlyArray<{
  id: string;
  label: string;
  sourceKinds: DevToolsDataSourceKind[];
}> = [
  { id: "devtools.performance", label: "Performance", sourceKinds: ["runtime", "host"] },
  { id: "devtools.runtime", label: "Runtime", sourceKinds: ["runtime", "event-bus"] },
  { id: "devtools.world", label: "World", sourceKinds: ["world"] },
  { id: "devtools.content", label: "Content", sourceKinds: ["data", "asset"] },
  {
    id: "devtools.presentation",
    label: "Presentation",
    sourceKinds: ["renderer", "camera", "input", "ui"]
  },
  { id: "devtools.host", label: "Host", sourceKinds: ["platform", "save", "audio"] },
  { id: "gamekits.devtools.commands", label: "Commands", sourceKinds: ["runtime"] }
];

export function createSandboxShellController(options: {
  viewportApi: NshWgpuViewportApi & { liveCount(): number };
  subscribeStatus: (slot: number, listener: (status: WgpuRendererStatus) => void) => () => void;
  onChange: () => void;
  os?: string;
}): SandboxShellController {
  const uiRuntime = createUiRuntime();
  const devtools = createDevToolsRuntime({
    profilerBudgetMs: 16.7,
    traceLimit: 120
  });
  const platform = createNshPlatform({
    os: options.os ?? "web",
    appInfo: { id: "org.gamekits.sandbox", name: "GameKits Sandbox", version: "0.1.0" }
  });

  for (const panel of STANDARD_DEVTOOLS_PANELS) {
    devtools.registerPanel({
      id: panel.id,
      label: panel.label,
      sourceKinds: [...panel.sourceKinds]
    });
  }

  let bootCount = 0;
  let startCount = 0;
  let stopCount = 0;
  let disposeCount = 0;
  let activeSessions = 0;
  let generation = 0;
  let tickCount = 0;
  let pickCount = 0;
  let inputCount = 0;
  let simTime = 0;
  let simSpeed = 1;
  let paused = false;
  let showGrid = true;
  let renderMode: "2d" | "3d" = "2d";
  let lastInput = "idle";
  let focusScope = "none";
  let gpuFormat = "pending";
  let lastPickPoint: [number, number] | undefined;
  let cameraYaw = 0.65;
  let cameraPitch = 0.42;
  let cameraDist = 18;
  let activeSceneId: SandboxNshSceneId = DEFAULT_SANDBOX_NSH_SCENE_ID;
  let currentTinyCamp: TinyCampSession | undefined;
  let currentCharacterLab: CharacterControllerLabSession | undefined;
  const frameSamples: number[] = [];
  const lifecycleLog: string[] = [];
  const recentEvents: string[] = [];

  const recordLifecycleEvent = (kind: "boot" | "start" | "stop" | "dispose", detail: string) => {
    if (kind === "boot") {
      bootCount += 1;
      activeSessions += 1;
    } else if (kind === "start") {
      startCount += 1;
    } else if (kind === "stop") {
      stopCount += 1;
    } else if (kind === "dispose") {
      disposeCount += 1;
      activeSessions = Math.max(0, activeSessions - 1);
    }
    pushLog(detail);
    pushEvent(`${kind}: ${detail}`);
  };

  const recordFrameSample = (deltaMs: number) => {
    tickCount += 1;
    frameSamples.push(deltaMs);
    if (frameSamples.length > 180) frameSamples.shift();
  };

  const recordFormatChange = (format: string) => {
    gpuFormat = format;
  };

  const pushLog = (entry: string) => {
    lifecycleLog.push(entry);
    if (lifecycleLog.length > 40) lifecycleLog.shift();
  };
  const pushEvent = (entry: string) => {
    recentEvents.push(entry);
    if (recentEvents.length > 32) recentEvents.shift();
  };

  devtools.registerDataSource({
    id: "sandbox.shell",
    label: "Sandbox Shell",
    kind: "runtime",
    snapshot: () => ({
      activeSceneId,
      generation,
      bootCount,
      disposeCount,
      activeSessions,
      renderMode,
      paused,
      simSpeed,
      tickCount,
      pickCount,
      inputCount
    }),
    actions: [
      {
        id: "sandbox.toggle_pause",
        label: "Toggle Pause",
        scope: "debug",
        execute: () => {
          paused = !paused;
          devtools.pushTrace({
            kind: "runtime",
            source: "sandbox.shell",
            label: paused ? "shell.paused" : "shell.resumed",
            severity: "info"
          });
          options.onChange();
        }
      },
      {
        id: "sandbox.reset_scene",
        label: "Reset Stage",
        scope: "debug",
        execute: () => {
          simTime = 0;
          lastPickPoint = undefined;
          cameraYaw = 0.65;
          cameraPitch = 0.42;
          cameraDist = 18;
          options.onChange();
        }
      }
    ]
  });

  devtools.registerDataSource({
    id: "sandbox.platform",
    label: "Platform NSH",
    kind: "platform",
    snapshot: () => ({
      id: platform.id,
      os: platform.os,
      lifecycle: platform.lifecycleState(),
      gpuFormat
    })
  });

  const percentile = (values: number[], p: number): number => {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
    return Number((sorted[idx] ?? 0).toFixed(2));
  };

  const buildDrawList2D = (scene: SandboxSceneShellMeta): WgpuDrawList2D => {
    const accent = scene.accentRgba;
    const commands: WgpuDrawList2D["commands"][number][] = [];
    if (showGrid) {
      for (let gx = 80; gx <= 720; gx += 80) {
        commands.push({
          op: "line",
          x1: gx,
          y1: 40,
          x2: gx,
          y2: 560,
          color: [0.16, 0.25, 0.36, 0.45],
          width: 1
        });
      }
      for (let gy = 80; gy <= 520; gy += 80) {
        commands.push({
          op: "line",
          x1: 40,
          y1: gy,
          x2: 760,
          y2: gy,
          color: [0.16, 0.25, 0.36, 0.45],
          width: 1
        });
      }
    }

    commands.push({
      op: "rect",
      x: 40,
      y: 40,
      w: 720,
      h: 520,
      stroke: [accent[0], accent[1], accent[2], 0.55],
      strokeWidth: 2,
      rounding: 14
    });

    const cx = 400;
    const cy = 300;
    const orbitX = cx + Math.cos(simTime * 1.1) * 140;
    const orbitY = cy + Math.sin(simTime * 0.85) * 95;
    const auxX = cx + Math.cos(simTime * 1.1 + 2.2) * 110;
    const auxY = cy + Math.sin(simTime * 0.85 + 2.2) * 80;

    commands.push({
      op: "line",
      x1: cx,
      y1: cy,
      x2: orbitX,
      y2: orbitY,
      color: [accent[0], accent[1], accent[2], 0.85],
      width: 2.5,
      dashed: true
    });
    commands.push({
      op: "arc",
      x: cx,
      y: cy,
      radius: 135,
      startAngle: simTime * 0.6,
      endAngle: simTime * 0.6 + Math.PI * 1.2,
      color: [accent[0], accent[1], accent[2], 0.65],
      width: 3
    });
    commands.push({
      op: "polygon",
      points: [
        [cx - 38, cy - 26],
        [cx + 38, cy - 26],
        [cx + 18, cy],
        [cx + 38, cy + 26],
        [cx - 38, cy + 26]
      ],
      fill: [accent[0] * 0.45, accent[1] * 0.45, accent[2] * 0.45, 0.9],
      stroke: [accent[0], accent[1], accent[2], 1],
      strokeWidth: 2,
      closed: true
    });
    commands.push({
      op: "circle",
      x: orbitX,
      y: orbitY,
      radius: 22,
      fill: accent,
      stroke: [1, 1, 1, 0.9],
      strokeWidth: 2
    });
    commands.push({
      op: "rect",
      x: auxX - 18,
      y: auxY - 18,
      w: 36,
      h: 36,
      fill: [0.22, 0.45, 0.72, 0.92],
      stroke: [0.85, 0.95, 1, 0.9],
      strokeWidth: 2,
      rounding: 6,
      rotation: simTime * 0.9
    });
    commands.push({
      op: "progress_bar",
      x: 260,
      y: 495,
      w: 280,
      h: 16,
      progress: (Math.sin(simTime * 1.3) + 1) * 0.5,
      bgColor: [0.1, 0.16, 0.24, 0.9],
      fillColor: accent,
      borderColor: [0.7, 0.84, 0.96, 0.6]
    });
    commands.push({
      op: "text",
      x: cx,
      y: 84,
      text: `${scene.shortLabel} - ${scene.title.toUpperCase()} (2D WGPU)`,
      color: [0.93, 0.96, 1, 1],
      size: 16,
      align: "center",
      bgColor: [0.05, 0.09, 0.14, 0.78]
    });

    if (lastPickPoint) {
      commands.push({
        op: "circle",
        x: lastPickPoint[0],
        y: lastPickPoint[1],
        radius: 16,
        stroke: [1, 0.88, 0.35, 1],
        strokeWidth: 3
      });
    }

    return {
      viewport: {
        logicalWidth: 800,
        logicalHeight: 600,
        cameraX: 400,
        cameraY: 300,
        zoom: 1,
        backgroundColor: [0.055, 0.085, 0.13, 1]
      },
      commands
    };
  };

  return {
    uiRuntime,
    devtools,
    platform,
    labLifecycle(sceneId, event) {
      if (event === "boot") {
        activeSceneId = sceneId;
        renderMode = "2d";
        currentTinyCamp = undefined;
        currentCharacterLab = undefined;
        lastPickPoint = undefined;
      }
      recordLifecycleEvent(event, `${sceneId}:${event}`);
      options.onChange();
    },
    activeTinyCamp() {
      return currentTinyCamp;
    },
    activeCharacterLab() {
      return currentCharacterLab;
    },
    createSceneSession(sceneId) {
      const scene = requireSandboxNshScene(sceneId);
      activeSceneId = scene.id;
      renderMode = scene.defaultRenderMode;
      lastPickPoint = undefined;
      generation += 1;
      const sessionGeneration = generation;
      const sessionKey = `${scene.id}-${sessionGeneration}`;

      if (scene.id === "tiny-camp") {
        currentCharacterLab = undefined;
        const tc = createTinyCampSession({
          viewportApi: options.viewportApi,
          subscribeStatus: options.subscribeStatus,
          uiRuntime,
          devtools,
          generation: sessionGeneration,
          onChange: options.onChange,
          onLifecycleEvent: recordLifecycleEvent,
          onFrameSample: recordFrameSample,
          onFormatChange: recordFormatChange
        });
        currentTinyCamp = tc;
        return {
          kind: "tiny-camp",
          sessionKey,
          scene,
          host: tc.host,
          uiRuntime,
          devtools,
          inputSink: tc.mainViewport.inputSink,
          logicalSize: tc.mainViewport.logicalSize,
          tinyCamp: tc,
          open: () => tc.mainViewport.open(),
          present: (slot) => tc.mainViewport.present(slot),
          close: (slot) => tc.mainViewport.close(slot),
          focus: (scope) => tc.mainViewport.focus(scope),
          key: (k, down) => tc.mainViewport.key(k, down),
          pick: (x, y) => tc.mainViewport.pick(x, y),
          resize: (w, h) => tc.mainViewport.resize(w, h),
          subscribeStatus: tc.mainViewport.subscribeStatus
        };
      }

      if (scene.id === "character-controller-lab") {
        currentTinyCamp = undefined;
        const cc = createCharacterControllerLabSession({
          viewportApi: options.viewportApi,
          subscribeStatus: options.subscribeStatus,
          uiRuntime,
          devtools,
          generation: sessionGeneration,
          onChange: options.onChange,
          onLifecycleEvent: recordLifecycleEvent,
          onFrameSample: recordFrameSample,
          onFormatChange: recordFormatChange
        });
        currentCharacterLab = cc;
        return {
          kind: "character-controller-lab",
          sessionKey,
          scene,
          host: cc.host,
          uiRuntime,
          devtools,
          inputSink: cc.viewport.inputSink,
          logicalSize: cc.viewport.logicalSize,
          characterLab: cc,
          open: () => cc.viewport.open(),
          present: (slot) => cc.viewport.present(slot),
          close: (slot) => cc.viewport.close(slot),
          focus: (scope) => cc.viewport.focus(scope),
          key: (k, down) => cc.viewport.key(k, down),
          pick: (x, y) => cc.viewport.pick(x, y),
          resize: (w, h) => cc.viewport.resize(w, h),
          subscribeStatus: cc.viewport.subscribeStatus
        };
      }

      currentTinyCamp = undefined;
      currentCharacterLab = undefined;
      let slotId = 0;
      let driver: WgpuGameDriver | undefined;
      let groundObj: string | undefined;
      let heroObj: string | undefined;
      let pillarObjs: string[] = [];
      let currentWidth = 800;
      let currentHeight = 600;
      let sessionBooted = false;
      let sessionDisposed = false;

      const world = createKootaWorld();
      const inputRouter = createInputRouter({
        defaultContexts: [{ id: "game", priority: 1, scopes: ["game"] }]
      });
      const inputSource = createNshInputSource({
        scope: "game",
        source: `sandbox.${scene.id}`,
        viewportTransform: {
          viewWidth: 800,
          viewHeight: 600,
          logicalWidth: 800,
          logicalHeight: 600
        },
        onInput(event: NormalizedInputEvent) {
          inputCount += 1;
          inputRouter.handle(event);
          if (event.phase === "scrolled" && event.wheelDelta) {
            cameraDist = Math.min(34, Math.max(8, cameraDist + event.wheelDelta * 0.04));
          } else if (
            event.phase === "moved" &&
            event.button === "MouseLeft" &&
            event.dx !== undefined
          ) {
            cameraYaw -= event.dx * 0.008;
            cameraPitch = Math.min(1.25, Math.max(0.12, cameraPitch + (event.dy ?? 0) * 0.006));
          } else if (event.device === "keyboard" && event.phase === "pressed") {
            if (event.code === "ArrowLeft" || event.code === "KeyA") cameraYaw -= 0.18;
            if (event.code === "ArrowRight" || event.code === "KeyD") cameraYaw += 0.18;
            if (event.code === "Space") paused = !paused;
          }
          lastInput = `${event.device}:${event.phase}${event.code ? `:${event.code}` : ""}`;
          pushEvent(`#${inputCount} [${event.scope ?? "-"}] ${lastInput}`);
          options.onChange();
        }
      });

      const game = createGame({
        world,
        eventBus: createEventBus(),
        seed: `sandbox.${scene.id}`,
        timing: { mode: "fixed", stepMs: 1000 / 60, maxStepsPerTick: 4 },
        modules: [
          {
            id: `sandbox.shell.${scene.id}`,
            install({ systems }) {
              devtools.pushTrace({
                kind: "runtime",
                source: `sandbox.${scene.id}`,
                label: "scene.module_install",
                severity: "info"
              });
              systems.register({
                id: `sandbox.shell.${scene.id}.step`,
                update(ctx) {
                  if (!paused) {
                    simTime += (ctx.delta / 1000) * simSpeed;
                  }
                }
              });
              return () => {
                devtools.pushTrace({
                  kind: "runtime",
                  source: `sandbox.${scene.id}`,
                  label: "scene.module_dispose",
                  severity: "info"
                });
              };
            }
          }
        ]
      });

      const host = createAppHost({
        id: `sandbox.${scene.id}`,
        services: [
          {
            key: { id: "sandbox.scene-session" },
            service: { sceneId: scene.id },
            lifecycle: {
              id: "sandbox.scene-session",
              async boot() {
                if (sessionBooted) return;
                sessionBooted = true;
                bootCount += 1;
                activeSessions += 1;
                pushLog(`#${sessionGeneration} ${scene.id}:boot`);

                const bridge = createNshWgpuHostBridge(options.viewportApi, slotId);
                driver = createWgpuDriver({ id: `wgpu.${scene.id}`, bridge });
                await driver.boot({ width: currentWidth, height: currentHeight });

                inputSource.start();
                options.onChange();
              },
              start() {
                startCount += 1;
                pushLog(`#${sessionGeneration} ${scene.id}:start`);
                driver?.start?.();
                game.start();
                options.onChange();
              },
              tick(_ctx: unknown, frame: { delta: number }) {
                const deltaMs = frame.delta;
                tickCount += 1;
                const frameHandle = devtools.startProfilerFrame({
                  deltaMs,
                  source: `sandbox.${scene.id}`,
                  tick: tickCount
                });
                if (deltaMs > 0) {
                  frameSamples.push(deltaMs);
                  if (frameSamples.length > 120) frameSamples.shift();
                }
                game.tick(deltaMs);
                if (driver) {
                  const adapters = driver.adapters();
                  const renderer = adapters.renderer;
                  const native = renderer.native();
                  if (renderMode === "3d") {
                    if (!groundObj) {
                      groundObj = renderer.createObject({
                        id: `${scene.id}.ground`,
                        type: "plane",
                        transform: {
                          position: { x: 0, y: -0.5, z: 0 },
                          scale: { x: 40, y: 0.2, z: 40 }
                        },
                        props: { color: "#132234" }
                      });
                      heroObj = renderer.createObject({
                        id: `${scene.id}.hero`,
                        type: "cube",
                        transform: {
                          position: { x: 0, y: 1.5, z: 0 },
                          scale: { x: 2.2, y: 2.2, z: 2.2 }
                        },
                        props: { color: rgbaToHex(scene.accentRgba), emissive: 0.28 }
                      });
                      pillarObjs = [];
                      for (let i = 0; i < 4; i += 1) {
                        const angle = (i / 4) * Math.PI * 2;
                        pillarObjs.push(
                          renderer.createObject({
                            id: `${scene.id}.pillar.${i}`,
                            type: "pillar",
                            transform: {
                              position: { x: Math.cos(angle) * 6, y: 1.4, z: Math.sin(angle) * 6 },
                              scale: { x: 1.2, y: 2.8, z: 1.2 }
                            },
                            props: { color: "#2d5a80" }
                          })
                        );
                      }
                    }
                    native.submitDrawList2d(undefined);
                    const eyeX = Math.cos(cameraYaw) * Math.cos(cameraPitch) * cameraDist;
                    const eyeY = Math.max(2, Math.sin(cameraPitch) * cameraDist);
                    const eyeZ = Math.sin(cameraYaw) * Math.cos(cameraPitch) * cameraDist;
                    adapters.camera3D.applyCameraState({
                      mode: "free",
                      position: { x: eyeX, y: eyeY, z: eyeZ },
                      target: { x: 0, y: 1.2, z: 0 },
                      up: { x: 0, y: 1, z: 0 },
                      projection: { kind: "perspective", fovDegrees: 48, near: 0.2, far: 300 },
                      zoom: 1,
                      viewport: { width: currentWidth, height: currentHeight }
                    });
                    if (groundObj) {
                      native.applyObjectState(groundObj, { visible: showGrid });
                    }
                    if (heroObj) {
                      native.applyObjectState(heroObj, {
                        position: { x: 0, y: 1.6 + Math.sin(simTime * 2) * 0.45, z: 0 },
                        rotation: { x: simTime * 0.4, y: simTime * 0.9, z: 0 },
                        visible: true
                      });
                    }
                    for (let i = 0; i < pillarObjs.length; i += 1) {
                      const a = (i / pillarObjs.length) * Math.PI * 2 + simTime * 0.25;
                      native.applyObjectState(pillarObjs[i]!, {
                        position: { x: Math.cos(a) * 6, y: 1.4, z: Math.sin(a) * 6 },
                        rotation: { x: 0, y: -a, z: 0 },
                        visible: true
                      });
                    }
                    native.flush();
                  } else {
                    if (groundObj || heroObj || pillarObjs.length > 0) {
                      if (groundObj) renderer.destroyObject(groundObj);
                      if (heroObj) renderer.destroyObject(heroObj);
                      for (const p of pillarObjs) renderer.destroyObject(p);
                      groundObj = undefined;
                      heroObj = undefined;
                      pillarObjs = [];
                      native.flush();
                    }
                    native.submitDrawList2d(buildDrawList2D(scene));
                  }
                  const st = native.frameStats();
                  if (st?.format && st.format !== gpuFormat) {
                    gpuFormat = st.format;
                    options.onChange();
                  }
                }
                devtools.endProfilerFrame(frameHandle);
                if (!paused && (tickCount === 1 || tickCount % 60 === 0)) options.onChange();
              },
              stop() {
                stopCount += 1;
                pushLog(`#${sessionGeneration} ${scene.id}:stop`);
                inputSource.stop();
                driver?.stop?.();
                game.stop();
                options.onChange();
              },
              dispose() {
                if (sessionDisposed) return;
                sessionDisposed = true;
                disposeCount += 1;
                if (sessionBooted) activeSessions = Math.max(0, activeSessions - 1);
                pushLog(`#${sessionGeneration} ${scene.id}:dispose`);
                inputSource.destroy();
                driver?.dispose?.();
                driver = undefined;
                game.dispose();
                world.dispose();
                options.onChange();
              }
            }
          }
        ]
      });

      return {
        kind: "shell",
        sessionKey,
        scene,
        host,
        uiRuntime,
        devtools,
        inputSink: inputSource.sink,
        logicalSize: { width: 800, height: 600 },
        open() {
          slotId = options.viewportApi.open();
          return slotId;
        },
        present() {
          // driver.adapters().renderer flushes directly during AppHost.tick().
        },
        close(slot) {
          options.viewportApi.close(slot);
        },
        focus(scope) {
          focusScope = scope;
          uiRuntime.setFocus({
            scope: scope === "game" ? "game" : "none",
            reason: "viewport.focus"
          });
          options.onChange();
        },
        key() {
          // Handled through inputSink -> @gamekits/input-core InputRouter.
        },
        pick(nx, ny) {
          pickCount += 1;
          const lx = 400 + nx * 300;
          const ly = 300 - ny * 300;
          lastPickPoint = [lx, ly];
          lastInput = `pick(${lx.toFixed(0)},${ly.toFixed(0)})`;
          pushEvent(`#${pickCount} [game] ${lastInput}`);
          options.onChange();
        },
        resize(width, height) {
          currentWidth = Math.max(1, Math.trunc(width));
          currentHeight = Math.max(1, Math.trunc(height));
          if (driver && sessionBooted && !sessionDisposed) {
            driver.resize?.({ width: currentWidth, height: currentHeight });
          }
        },
        subscribeStatus: options.subscribeStatus
      };
    },
    setRenderMode(mode) {
      renderMode = mode;
      pushLog(`mode:${mode}`);
      options.onChange();
    },
    setPaused(next) {
      paused = next;
      options.onChange();
    },
    setSimSpeed(speed) {
      simSpeed = speed;
      options.onChange();
    },
    setShowGrid(show) {
      showGrid = show;
      options.onChange();
    },
    resetActiveScene() {
      simTime = 0;
      lastPickPoint = undefined;
      cameraYaw = 0.65;
      cameraPitch = 0.42;
      cameraDist = 18;
      options.onChange();
    },
    counters() {
      return {
        bootCount,
        startCount,
        stopCount,
        disposeCount,
        activeSessions,
        liveViewportSlots: options.viewportApi.liveCount(),
        generation,
        tickCount,
        pickCount,
        inputCount,
        p50FrameMs: percentile(frameSamples, 0.5),
        p95FrameMs: percentile(frameSamples, 0.95),
        renderMode,
        paused,
        simSpeed,
        showGrid,
        lastInput,
        focusScope,
        gpuFormat,
        lifecycleLog: [...lifecycleLog],
        recentEvents: [...recentEvents]
      };
    }
  };
}

function rgbaToHex(rgba: readonly [number, number, number, number]): string {
  const ch = (v: number) =>
    Math.min(255, Math.max(0, Math.round(v * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${ch(rgba[0])}${ch(rgba[1])}${ch(rgba[2])}`;
}
