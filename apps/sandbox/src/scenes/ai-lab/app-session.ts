import { createConfiguredAppHost, type AppHost } from "@gamekits/app-host";
import { createWorldSession } from "../world-session";
import type { DevToolsRuntime } from "@gamekits/devtools";
import type { UiRuntime } from "@gamekits/ui-core";
import { aiLabAppDefinition } from "./app-definition";
import { createAiLabWebProfile, type AiLabAppContext } from "./app-profile";
import type { AiLabController } from "./runtime";

export type AiLabAppSession = {
  scene: AiLabController;
  devtools?: DevToolsRuntime | undefined;
  host: AppHost;
  advance: AiLabController["advance"];
  afterTick: AiLabController["afterTick"];
  release(): void;
};

export function createAiLabAppSession(options: { uiRuntime: UiRuntime }): AiLabAppSession {
  return createWorldSession((world) => {
    const context: AiLabAppContext = { uiRuntime: options.uiRuntime };
    const { host } = createConfiguredAppHost({
      app: aiLabAppDefinition,
      profile: createAiLabWebProfile({ ...options, world }),
      context
    });
    const scene = requireScene(context);
    host.services.register({
      key: { id: "ai-lab.scene" },
      service: scene,
      lifecycle: {
        id: "ai-lab.scene",
        dependencies: ["game"],
        boot: scene.start,
        dispose: scene.dispose
      }
    });
    return {
      host,
      scene,
      devtools: context.devtools,
      advance: scene.advance,
      afterTick: scene.afterTick
    };
  });
}

function requireScene(context: AiLabAppContext): AiLabController {
  if (!context.scene) {
    throw new Error("AI Lab controller was not exposed by App Host");
  }
  return context.scene;
}
