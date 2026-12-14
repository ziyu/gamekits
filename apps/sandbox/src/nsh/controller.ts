import { createStandardDevToolsPanels } from "@gamekits/app-host";
import { createDevToolsRuntime, type DevToolsRuntime } from "@gamekits/devtools";
import type { NshWgpuViewportApi, WgpuRendererStatus } from "@gamekits/driver-wgpu";
import type { NshPlatformRuntime } from "@gamekits/platform-nsh";
import { createTargetPlatform } from "@gamekits/nsh-profile/platform";
import { createUiRuntime, type UiRuntime } from "@gamekits/ui-core";
import {
  DEFAULT_SANDBOX_NSH_SCENE_ID,
  requireSandboxNshScene,
  type SandboxNshSceneId
} from "./scene-catalog";
import { createTinyCampSession } from "../scenes/tiny-camp/session";
import { createCharacterControllerLabSession } from "../scenes/character-controller-lab/session";
import type { TinyCampSession } from "../scenes/tiny-camp/session-types";
import type { CharacterControllerLabSession } from "../scenes/character-controller-lab/session-types";

type SceneCommands = { paused(): boolean; setPaused(value: boolean): void; reset(): void };
export type ShellLifecycleCounters = {
  bootCount: number;
  startCount: number;
  stopCount: number;
  disposeCount: number;
  activeSessions: number;
  liveViewportSlots: number;
  generation: number;
  tickCount: number;
  p50FrameMs: number;
  p95FrameMs: number;
  renderMode: "2d" | "3d";
  gpuFormat: string;
  lifecycleLog: string[];
};

export type SandboxShellController = {
  readonly uiRuntime: UiRuntime;
  readonly devtools: DevToolsRuntime;
  openTinyCamp(): TinyCampSession;
  openCharacterLab(): CharacterControllerLabSession;
  readonly platform: NshPlatformRuntime;
  labLifecycle(sceneId: SandboxNshSceneId, event: "boot" | "start" | "stop" | "dispose"): void;
  counters(): ShellLifecycleCounters;
};

export function createSandboxShellController(options: {
  viewportApi: NshWgpuViewportApi & { liveCount(): number };
  subscribeStatus: (slot: number, listener: (status: WgpuRendererStatus) => void) => () => void;
  onChange: () => void;
}): SandboxShellController {
  const uiRuntime = createUiRuntime();
  const devtools = createDevToolsRuntime({
    profilerBudgetMs: 16.7,
    traceLimit: 120
  });
  const platform = createTargetPlatform();

  for (const panel of createStandardDevToolsPanels({})) {
    devtools.registerPanel(panel);
  }

  let bootCount = 0;
  let startCount = 0;
  let stopCount = 0;
  let disposeCount = 0;
  let activeSessions = 0;
  let generation = 0;
  let tickCount = 0;
  let gpuFormat = "pending";
  let activeSceneId: SandboxNshSceneId = DEFAULT_SANDBOX_NSH_SCENE_ID;
  let commands: SceneCommands | undefined;
  const frameSamples: number[] = [];
  const lifecycleLog: string[] = [];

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
      renderMode: requireSandboxNshScene(activeSceneId).defaultRenderMode,
      paused: commands?.paused(),
      tickCount
    }),
    actions: [
      {
        id: "sandbox.toggle_pause",
        label: "Toggle Pause",
        scope: "debug",
        execute: () => {
          if (!commands) throw Error("The active scene does not offer a pause command");
          const paused = !commands.paused();
          commands.setPaused(paused);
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
          if (!commands) throw Error("The active scene does not offer a reset command");
          commands.reset();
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
  const sessionOptions = (id: SandboxNshSceneId) => {
    activeSceneId = id;
    const sessionGeneration = ++generation;
    return {
      ...options,
      uiRuntime,
      devtools,
      generation: sessionGeneration,
      onFrameSample: recordFrameSample,
      onFormatChange: recordFormatChange,
      onLifecycleEvent(kind: "boot" | "start" | "stop" | "dispose", detail: string) {
        if (kind === "dispose" && sessionGeneration === generation) commands = undefined;
        recordLifecycleEvent(kind, detail);
      }
    };
  };
  return {
    uiRuntime,
    devtools,
    platform,
    labLifecycle(sceneId, event) {
      if (event === "boot") {
        activeSceneId = sceneId;
        commands = undefined;
      }
      recordLifecycleEvent(event, `${sceneId}:${event}`);
      options.onChange();
    },
    openTinyCamp() {
      const camp = createTinyCampSession(sessionOptions("tiny-camp"));
      commands = { paused: camp.isPaused, setPaused: camp.setPaused, reset: camp.resetCamera };
      return camp;
    },
    openCharacterLab() {
      const lab = createCharacterControllerLabSession(sessionOptions("character-controller-lab"));
      commands = { paused: lab.isPaused, setPaused: lab.setPaused, reset: lab.reset };
      return lab;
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
        p50FrameMs: percentile(frameSamples, 0.5),
        p95FrameMs: percentile(frameSamples, 0.95),
        renderMode: requireSandboxNshScene(activeSceneId).defaultRenderMode,
        gpuFormat,
        lifecycleLog: [...lifecycleLog]
      };
    }
  };
}
