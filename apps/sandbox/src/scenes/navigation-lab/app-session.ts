import { createConfiguredAppHost, type AppHost } from "@gamekits/app-host";
import { createWorldSession } from "../world-session";
import type { DevToolsRuntime } from "@gamekits/devtools";
import type { PlatformRuntime } from "@gamekits/platform-core";
import type { UiRuntime } from "@gamekits/ui-core";
import { navigationLabAppDefinition } from "./app-definition";
import { createNavigationLabWebProfile, type NavigationLabAppContext } from "./app-profile";
import type { NavigationLabBackendProvider } from "./backends";
import { NAVIGATION_LAB_SCENARIO, type NavigationLabScenarioDefinition } from "./scenario";
import type { NavigationLabController } from "./types";

export type NavigationLabAppSession = {
  scenario: NavigationLabScenarioDefinition;
  backend: NavigationLabBackendProvider;
  scene: NavigationLabController;
  devtools?: DevToolsRuntime | undefined;
  host: AppHost;
  release(): void;
};

export function createNavigationLabAppSession(options: {
  uiRuntime: UiRuntime;
  platform?: PlatformRuntime | undefined;
  scenario?: NavigationLabScenarioDefinition | undefined;
  backend: NavigationLabBackendProvider;
}): NavigationLabAppSession {
  const scenario = options.scenario ?? NAVIGATION_LAB_SCENARIO;
  return createWorldSession((world) => {
    const context: NavigationLabAppContext = { uiRuntime: options.uiRuntime };
    const { host } = createConfiguredAppHost({
      app: navigationLabAppDefinition,
      profile: createNavigationLabWebProfile({ ...options, scenario, world }),
      context
    });
    return {
      host,
      scenario,
      backend: options.backend,
      scene: requireScene(context),
      devtools: context.devtools
    };
  });
}

function requireScene(context: NavigationLabAppContext): NavigationLabController {
  if (!context.scene) {
    throw new Error("Navigation Lab runtime was not exposed by App Host");
  }
  return context.scene;
}
