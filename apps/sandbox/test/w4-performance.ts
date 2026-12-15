import { createMemoryPlatform } from "@gamekits/platform-web";
import { startSession } from "./running-session";
import { createUiRuntime } from "@gamekits/ui-core";
import { createAiLabAppSession } from "../src/scenes/ai-lab/app-session";
import { createNavigationLabAppSession } from "../src/scenes/navigation-lab/app-session";
import {
  BLACKGLASS_BASIN_SCENARIO,
  createBlackglassRecastNavigationLabBackendProvider
} from "../src/scenes/navigation-lab/scenarios";
import { replayAiLab } from "./w3-replay";
import type { NavigationLabBackendDebugView } from "../src/scenes/navigation-lab/backends/debug-view";
import type { NavigationLabSnapshot } from "../src/scenes/navigation-lab/types";

export type BlackglassTiming = {
  bakeMs: number;
  bootMs: number;
  ticks: Array<{
    runtimeMs: number;
    queryMs: number;
    queries: number;
    snapshotMs: number;
    snapshotQueryMs: number;
  }>;
  snapshot: NavigationLabSnapshot;
  debugView: NavigationLabBackendDebugView;
};

export async function measureBlackglass(): Promise<BlackglassTiming> {
  const backend = createBlackglassRecastNavigationLabBackendProvider();
  const started = performance.now();
  await backend.prepare?.();
  const bakeMs = performance.now() - started;
  let queryMs = 0;
  let queryCount = 0;
  const prepared = performance.now();
  const session = await startSession(
    createNavigationLabAppSession({
      platform: createMemoryPlatform(),
      uiRuntime: createUiRuntime(),
      scenario: BLACKGLASS_BASIN_SCENARIO,
      backend: {
        ...backend,
        createBackendFactories: () =>
          backend.createBackendFactories().map((factory) => ({
            ...factory,
            create(options) {
              const adapter = factory.create(options);
              return {
                ...adapter,
                sampleRoute(route, point, profile) {
                  const begin = performance.now();
                  const sample = adapter.sampleRoute!(route, point, profile);
                  queryMs += performance.now() - begin;
                  queryCount += 1;
                  return sample;
                },
                ...(adapter.sampleRouteBatch === undefined
                  ? {}
                  : {
                      sampleRouteBatch(route, points, profile) {
                        const begin = performance.now();
                        const samples = adapter.sampleRouteBatch!(route, points, profile);
                        queryMs += performance.now() - begin;
                        queryCount += points.length;
                        return samples;
                      }
                    })
              };
            }
          }))
      }
    })
  );
  const bootMs = performance.now() - prepared;
  try {
    session.scene.runStress(250);
    let elapsed = 0;
    while (session.scene.snapshot().stress?.status === "planning" && elapsed < 1600) {
      session.tick(16, (elapsed += 16));
    }
    const ticks = [];
    let snapshot = session.scene.snapshot();
    if (snapshot.stress?.activeAgents !== 250)
      throw Error("Blackglass sample did not reach 250 agents");
    for (let i = 0; i < 8; i += 1) {
      const queryStart = queryMs;
      const countStart = queryCount;
      const start = performance.now();
      session.tick(16, (elapsed += 16));
      const ticked = performance.now();
      const stepQueryMs = queryMs - queryStart;
      const stepQueries = queryCount - countStart;
      snapshot = session.scene.snapshot();
      const read = performance.now();
      ticks.push({
        runtimeMs: ticked - start,
        queryMs: stepQueryMs,
        queries: stepQueries,
        snapshotMs: read - ticked,
        snapshotQueryMs: queryMs - queryStart - stepQueryMs
      });
    }
    return { bakeMs, bootMs, ticks, snapshot, debugView: backend.debugView };
  } finally {
    await session.dispose();
  }
}

export async function measureAiLab() {
  const session = await startSession(createAiLabAppSession({ uiRuntime: createUiRuntime() }));
  try {
    const { stress } = replayAiLab(session);
    return stress;
  } finally {
    await session.dispose();
  }
}
