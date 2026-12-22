import { createMemoryPlatform } from "@gamekits/platform-web";
import { createNavigationRuntime } from "@gamekits/navigation-core";
import { NAVIGATION_NAVMESH_SOURCE_TYPE } from "@gamekits/navigation-navmesh";
import {
  createRecastNavigationBackend,
  prepareRecastNavigationArtifact
} from "@gamekits/navigation-recast";
import { compileBlackglassTerrainNavMeshSource } from "../src/scenes/navigation-lab/backends/blackglass-terrain-navmesh";
import { createBlackglassNavigationLayout } from "../src/scenes/navigation-lab/backends/blackglass-layout";
import { NAVIGATION_LAB_PROFILES } from "../src/scenes/navigation-lab/scenario";
import { createUiRuntime } from "@gamekits/ui-core";
import { createNavigationLabAppSession } from "../src/scenes/navigation-lab/app-session";
import {
  BLACKGLASS_BASIN_SCENARIO,
  createBlackglassRecastNavigationLabBackendProvider
} from "../src/scenes/navigation-lab/scenarios";
import { startSession } from "./running-session";

export default async function runBlackglass() {
  const backend = createBlackglassRecastNavigationLabBackendProvider();
  const start = performance.now();
  await backend.prepare?.();
  const bakeMs = performance.now() - start;
  const sessions = [];
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const openedAt = performance.now();
    const session = await startSession(
      createNavigationLabAppSession({
        platform: createMemoryPlatform(),
        uiRuntime: createUiRuntime(),
        scenario: BLACKGLASS_BASIN_SCENARIO,
        backend
      })
    );
    const openMs = performance.now() - openedAt;
    const scene = session.scene;
    let elapsed = 0;
    const tick = (count = 1) => {
      for (let i = 0; i < count; i += 1) session.tick(16, (elapsed += 16));
    };
    try {
      scene.setProfile("profile.hauler");
      scene.requestPath();
      tick();
      const path = scene.snapshot().lastResult;
      scene.repeatLastRequest();
      tick();
      const repeat = scene.snapshot().lastResult;
      scene.toggleGate();
      scene.requestPath();
      tick();
      const detour = scene.snapshot().lastResult;
      scene.cycleSwamp();
      scene.cycleSwamp();
      scene.requestPath();
      tick();
      const blocked = scene.snapshot().lastResult;
      scene.runLockdown();
      tick();
      const lockdown = scene.snapshot().lastResult;
      scene.togglePortal();
      scene.requestField();
      tick();
      const rally = scene.snapshot();
      tick(20);
      const advanced = scene.snapshot().agents[0]?.position;
      scene.releaseRoute();
      const released = scene.snapshot();
      scene.cancelProbe();
      tick();
      const cancelled = scene.snapshot().lastResult;
      scene.reset();
      scene.runStress(250);
      const stressTickWallMs: number[] = [];
      for (let index = 0; index < 40; index += 1) {
        const began = performance.now();
        tick();
        stressTickWallMs.push(performance.now() - began);
      }
      const stress = scene.snapshot().stress;
      scene.stopStress();
      if (
        path?.status !== "complete" ||
        repeat?.status !== "complete" ||
        repeat.cache !== "hit" ||
        detour?.status !== "complete" ||
        lockdown?.status !== "failed" ||
        rally.activeRoute?.kind !== "field" ||
        !advanced ||
        released.navigation.retainedRoutes !== 0 ||
        cancelled?.status !== "cancelled" ||
        stress?.activeAgents !== 250
      ) {
        throw new Error(
          JSON.stringify({
            path: path?.status,
            repeat: repeat?.status,
            detour: detour?.status,
            blocked: blocked?.status,
            lockdown: lockdown?.status,
            rally: rally.activeRoute?.kind,
            advanced,
            retained: released.navigation.retainedRoutes,
            cancelled: cancelled?.status,
            stress
          })
        );
      }
      sessions.push({
        openMs,
        path,
        repeat,
        detour,
        blocked,
        lockdown,
        backend: rally.navigation.backend,
        rally: rally.activeRoute,
        vectors: rally.fieldVectors.slice(0, 8),
        initialAgent: rally.agents[0]?.position,
        advanced,
        released: released.navigation.retainedRoutes,
        cancelled,
        stressTickWallMs,
        stress
      });
    } finally {
      await session.dispose();
    }
  }
  return { bakeMs, sessions };
}

export async function probeBlackglassBatch() {
  const scenario = BLACKGLASS_BASIN_SCENARIO;
  const source = compileBlackglassTerrainNavMeshSource("blackglass-batch-probe");
  const layout = createBlackglassNavigationLayout("blackglass-batch-probe", "recast", {
    id: source.id,
    type: NAVIGATION_NAVMESH_SOURCE_TYPE
  });
  const bakeStarted = performance.now();
  const artifact = await prepareRecastNavigationArtifact(source, layout);
  const bakeMs = performance.now() - bakeStarted;
  const options = { source, layout, queryHalfExtents: { x: 2, y: 2, z: 3 } };
  const shared = createRecastNavigationBackend({ ...options, artifact });
  const profiles = [...NAVIGATION_LAB_PROFILES];
  const navigation = createNavigationRuntime({ backend: shared, profiles });
  const normal = createNavigationRuntime({
    backend: createRecastNavigationBackend(options),
    profiles
  });
  const request = {
    requesterId: "batch-probe",
    profileId: "profile.scout",
    start: scenario.start,
    goal: scenario.goal,
    goalKey: scenario.goalKey
  };
  const points = [...scenario.fieldSamplePoints, scenario.goal, { x: 1000, y: 1000 }];
  try {
    const preparedPath = navigation.requestPath({ ...request, id: "path" });
    const normalPath = normal.requestPath({ ...request, id: "path" });
    navigation.update(16, 16);
    normal.update(16, 16);
    const path = navigation.poll(preparedPath);
    if (
      path.status !== "complete" ||
      JSON.stringify(path) !== JSON.stringify(normal.poll(normalPath))
    ) {
      throw Error("Blackglass normal bake and prepared artifact paths differ");
    }
    const samples = [];
    const provider = createBlackglassRecastNavigationLabBackendProvider();
    for (const [stage, obstacle] of [
      ["open", undefined],
      ["door", { target: provider.obstacleBindings.bridge, blocked: true }],
      ["swamp", { target: provider.obstacleBindings.marsh, costMultiplier: 2 }],
      ["relay", { target: provider.obstacleBindings.waystone, blocked: false }]
    ] as const) {
      if (obstacle) navigation.updateObstacle({ ...obstacle, id: stage });
      const field = navigation.requestPath({ ...request, id: stage, routeKind: "field" });
      navigation.update(16, 32 + samples.length * 16);
      const result = navigation.poll(field);
      if (result.status !== "complete") throw Error(`Missing Blackglass field: ${stage}`);
      const { routeId } = result.route;
      const started = performance.now();
      const scalar = points.map((point) => navigation.sampleRoute(routeId, point));
      const scalarMs = performance.now() - started;
      const batchStarted = performance.now();
      const batch = navigation.sampleRouteBatch(routeId, points);
      const batchMs = performance.now() - batchStarted;
      if (JSON.stringify(batch) !== JSON.stringify(scalar) || batch.at(-1)?.status !== "missing") {
        const mismatch = batch.findIndex(
          (sample, index) => JSON.stringify(sample) !== JSON.stringify(scalar[index])
        );
        throw Error(
          `Blackglass ${stage} sample ${mismatch}: ${JSON.stringify([scalar[mismatch], batch[mismatch]])}`
        );
      }
      const load = Array.from({ length: 250 }, (_, index) => points[index % points.length]!);
      const wallMs = Array.from({ length: 4 }, () => {
        const began = performance.now();
        const results = navigation.sampleRouteBatch(routeId, load);
        if (results.length !== load.length) throw Error("Blackglass batch lost samples");
        return performance.now() - began;
      });
      navigation.releaseRoute(routeId);
      if (
        navigation.sampleRouteBatch(routeId, points).some((sample) => sample.status !== "missing")
      ) {
        throw Error(`Released Blackglass field remains sampleable: ${stage}`);
      }
      samples.push({
        stage,
        cost: result.route.cost,
        scalarMs,
        batchMs,
        wallMs,
        samples: points.length
      });
    }
    const cancelled = navigation.requestPath({ ...request, id: "cancel", routeKind: "field" });
    navigation.cancel(cancelled);
    if (navigation.poll(cancelled).status !== "cancelled")
      throw Error("Blackglass cancellation lost");
    return {
      batch: shared.sampleRouteBatch !== undefined,
      bakeMs,
      polygons: artifact.polygonCount,
      artifactBytes: artifact.data.byteLength,
      pathCost: path.route.cost,
      samples
    };
  } finally {
    navigation.dispose();
    normal.dispose();
  }
}
