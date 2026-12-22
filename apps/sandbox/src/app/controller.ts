import { createStandardDevToolsPanels } from "@gamekits/app-host";
import { createDevToolsRuntime, type DevToolsRuntime } from "@gamekits/devtools";
import type { PlatformRuntime } from "@gamekits/platform-core";
import { profile } from "@app/profile";
import { createUiRuntime, type UiRuntime } from "@gamekits/ui-core";
import {
  DEFAULT_SANDBOX_SCENE_ID,
  requireSandboxScene,
  type SandboxSceneId
} from "../scenes/catalog";
import { createTinyCampSession } from "../scenes/tiny-camp/session";
import { createCharacterControllerLabSession } from "../scenes/character-controller-lab/session";
import type { TinyCampSession } from "../scenes/tiny-camp/session-types";
import type { CharacterControllerLabSession } from "../scenes/character-controller-lab/session-types";

export const { exportTextFile } = profile.adapters;
export { prepareScene } from "./prepare";
export { createAiLabAppSession } from "../scenes/ai-lab/app-session";
export { openAnimatorLab } from "../scenes/animator-lab/session";
export { openAudioLab } from "../scenes/audio-lab/session";
export { CHARACTER_CONTROLLER_LAB_STATIONS } from "../scenes/character-controller-lab/session";
export { openCombatLab } from "../scenes/combat/session";
export { openProjectileLab } from "../scenes/multiplayer-projectile-lab/session";
export { createNavigationLabAppSession } from "../scenes/navigation-lab/app-session";
export { listNavigationLabScenarioProviders } from "../scenes/navigation-lab/scenarios";

type SceneCommands = { paused(): boolean; setPaused(value: boolean): void; reset(): void };
export type SandboxShellController = {
  readonly uiRuntime: UiRuntime;
  readonly devtools: DevToolsRuntime;
  openTinyCamp(): TinyCampSession;
  openCharacterLab(): CharacterControllerLabSession;
  readonly platform: PlatformRuntime;
  selectScene(id: SandboxSceneId): void;
};

export function createSandboxShellController(options: {
  platform: PlatformRuntime;
  platformDiagnostics: () => Record<string, unknown>;
  onChange: () => void;
}): SandboxShellController {
  const uiRuntime = createUiRuntime();
  const devtools = createDevToolsRuntime({
    profilerBudgetMs: 16.7,
    traceLimit: 120
  });
  const { platform } = options;

  for (const panel of createStandardDevToolsPanels({})) {
    devtools.registerPanel(panel);
  }

  let gpuFormat = "pending";
  let activeSceneId: SandboxSceneId = DEFAULT_SANDBOX_SCENE_ID;
  let commands: SceneCommands | undefined;
  devtools.registerDataSource({
    id: "sandbox.shell",
    label: "Sandbox Shell",
    kind: "runtime",
    snapshot: () => ({
      activeSceneId,
      renderMode: requireSandboxScene(activeSceneId).defaultRenderMode,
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
    label: "Platform",
    kind: "platform",
    snapshot: () => ({
      ...options.platformDiagnostics(),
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
