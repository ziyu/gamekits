import { createConfiguredAppHost, type AppHost } from "@gamekits/app-host";
import type { DevToolsRuntime } from "@gamekits/devtools";
import { profile } from "@app/profile";
import type { PlatformRuntime } from "@gamekits/platform-core";
import type { UiRuntime } from "@gamekits/ui-core";
import { createWorldSession } from "../world-session";
import { combatRangeAppDefinition } from "./app-definition";
import { createCombatRangeProfile, type CombatRangeAppContext } from "./app-profile";
import type { CombatRangeController } from "./runtime";

export type CombatLabSession = {
  scene: CombatRangeController;
  devtools: DevToolsRuntime | undefined;
  host: AppHost;
  release(): void;
};

export async function openCombatLab(options: {
  platform: PlatformRuntime;
  uiRuntime: UiRuntime;
}): Promise<CombatLabSession> {
  const { two: backend } = await profile.adapters.loadPhysics2d({
    actor: 1,
    cover: 2,
    projectile: 4
  });
  return createWorldSession((world) => {
    const context: CombatRangeAppContext = { uiRuntime: options.uiRuntime };
    const { host } = createConfiguredAppHost({
      app: combatRangeAppDefinition,
      profile: createCombatRangeProfile({ ...options, backend, world }),
      context
    });
    const scene = context.scene;
    if (!scene) throw new Error("Combat Range controller was not exposed");
    return { host, scene, devtools: context.devtools };
  });
}
