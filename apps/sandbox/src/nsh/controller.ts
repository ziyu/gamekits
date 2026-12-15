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
export type SandboxShellController = {
  readonly uiRuntime: UiRuntime;
  readonly devtools: DevToolsRuntime;
  openTinyCamp(): TinyCampSession;
  openCharacterLab(): CharacterControllerLabSession;
  readonly platform: NshPlatformRuntime;
  selectScene(id: SandboxNshSceneId): void;
};

export function createSandboxShellController(options: {
  viewportApi: NshWgpuViewportApi;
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

  let gpuFormat = "pending";
  let activeSceneId: SandboxNshSceneId = DEFAULT_SANDBOX_NSH_SCENE_ID;
  let commands: SceneCommands | undefined;
  devtools.registerDataSource({
    id: "sandbox.shell",
    label: "Sandbox Shell",
    kind: "runtime",
    snapshot: () => ({
      activeSceneId,
      renderMode: requireSandboxNshScene(activeSceneId).defaultRenderMode,
      paused: commands?.paused()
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
      window: platform.windowSnapshot(),
      gpuFormat
    })
  });

  const sessionOptions = {
    ...options,
    uiRuntime,
    devtools,
    onFormatChange(format: string) {
      gpuFormat = format;
    }
  };
  return {
    uiRuntime,
    devtools,
    platform,
    selectScene(id) {
      activeSceneId = id;
      commands = undefined;
      gpuFormat = "pending";
    },
    openTinyCamp() {
      const camp = createTinyCampSession(sessionOptions);
      commands = { paused: camp.isPaused, setPaused: camp.setPaused, reset: camp.resetCamera };
      return camp;
    },
    openCharacterLab() {
      const lab = createCharacterControllerLabSession(sessionOptions);
      commands = { paused: lab.isPaused, setPaused: lab.setPaused, reset: lab.reset };
      return lab;
    }
  };
}
