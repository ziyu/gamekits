import { createConfiguredAppHost, type AppHost } from "@gamekits/app-host";
import type { DevToolsRuntime } from "@gamekits/devtools";
import { loadPhysics2d } from "@gamekits/nsh-profile/physics2d";
import type { PlatformRuntime } from "@gamekits/platform-core";
import type { UiRuntime } from "@gamekits/ui-core";
import { combatRangeAppDefinition } from "../scenes/combat/app-definition";
import { createCombatRangeProfile, type CombatRangeAppContext } from "../scenes/combat/app-profile";
import type { CombatRangeController } from "../scenes/combat/runtime";

export type CombatLabSession = {
  scene: CombatRangeController;
  devtools: DevToolsRuntime | undefined;
  tick: AppHost["tick"];
  dispose: AppHost["dispose"];
};

export async function openCombatLab(options: {
  platform: PlatformRuntime;
  uiRuntime: UiRuntime;
}): Promise<CombatLabSession> {
  const { two: backend } = await loadPhysics2d({ actor: 1, cover: 2, projectile: 4 });
  const context: CombatRangeAppContext = { uiRuntime: options.uiRuntime };
  const { host } = createConfiguredAppHost({
    app: combatRangeAppDefinition,
    profile: createCombatRangeProfile({ ...options, backend }),
    context
  });
  try {
    await host.boot();
    await host.start();
    const scene = context.scene;
    if (!scene) throw new Error("Combat Range controller was not exposed");
    return {
      scene,
      devtools: context.devtools,
      tick: host.tick,
      dispose: host.dispose
    };
  } catch (error) {
    await host.dispose();
    throw error;
  }
}
