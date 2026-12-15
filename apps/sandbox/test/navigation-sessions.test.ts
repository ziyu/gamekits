import { createMemoryPlatform } from "@gamekits/platform-web";
import { createConfiguredAppHost } from "@gamekits/app-host";
import { createUiRuntime } from "@gamekits/ui-core";
import { createKootaWorld } from "@gamekits/world-koota";
import { describe, expect, it } from "vitest";
import { navigationLabAppDefinition } from "../src/scenes/navigation-lab/app-definition";
import {
  createNavigationLabWebProfile,
  type NavigationLabAppContext
} from "../src/scenes/navigation-lab/app-profile";
import { createNavigationLabAppSession } from "../src/scenes/navigation-lab/app-session";
import { GRAPH_NAVIGATION_LAB_BACKEND } from "../src/scenes/navigation-lab/backends";
import {
  BLACKGLASS_BASIN_SCENARIO,
  BLACKGLASS_GRID_NAVIGATION_LAB_BACKEND
} from "../src/scenes/navigation-lab/scenarios";
import { startSession } from "./running-session";

describe("Navigation Lab App Host integration", () => {
  it("boots through App Host with provider identity and distinct DevTools sources", async () => {
    const uiRuntime = createUiRuntime();
    const context: NavigationLabAppContext = { uiRuntime };
    const world = createKootaWorld();
    const configured = createConfiguredAppHost({
      app: navigationLabAppDefinition,
      profile: createNavigationLabWebProfile({
        platform: createMemoryPlatform(),
        world,
        uiRuntime,
        backend: GRAPH_NAVIGATION_LAB_BACKEND
      }),
      context
    });

    try {
      await configured.host.boot();
      await configured.host.start();
      configured.host.tick(16, 16);

      expect(context.scene?.snapshot()).toMatchObject({
        running: true,
        scenario: { id: "ashen-ford" },
        backend: { id: "graph", label: "Authored Graph" }
      });
      expect(context.scenarioId).toBe("ashen-ford");
      expect(context.backendId).toBe("graph");
      expect(context.devtools?.snapshot().dataSources.map((source) => source.id)).toEqual(
        expect.arrayContaining(["navigation", "navigation-lab"])
      );
      expect(uiRuntime.panel("gamekits.devtools.launcher")?.defaultProps).toMatchObject({
        pins: { defaultCollapsed: ["devtools.performance"] }
      });
    } finally {
      try {
        await configured.host.dispose();
      } finally {
        world.dispose();
      }
    }
  });

  it("rebuilds an App Host session for a new provider without changing the scene API", async () => {
    const uiRuntime = createUiRuntime();
    const first = await startSession(
      createNavigationLabAppSession({
        platform: createMemoryPlatform(),
        uiRuntime,
        backend: GRAPH_NAVIGATION_LAB_BACKEND
      })
    );
    let controllerApi: string[];
    try {
      controllerApi = Object.keys(first.scene).sort();
      first.scene.requestPath();
      first.tick(16, 16);
      expect(first.scene.snapshot().lastResult?.status).toBe("complete");
    } finally {
      await first.dispose();
    }

    const second = await startSession(
      createNavigationLabAppSession({
        platform: createMemoryPlatform(),
        uiRuntime,
        scenario: BLACKGLASS_BASIN_SCENARIO,
        backend: BLACKGLASS_GRID_NAVIGATION_LAB_BACKEND
      })
    );
    try {
      expect(Object.keys(second.scene).sort()).toEqual(controllerApi);
      expect(second.scene.snapshot()).toMatchObject({
        scenario: { id: "blackglass-basin" },
        backend: { id: "grid" }
      });
      second.scene.requestPath();
      second.tick(16, 16);
      expect(second.scene.snapshot().lastResult?.status).toBe("complete");
    } finally {
      await second.dispose();
    }
  });
});
