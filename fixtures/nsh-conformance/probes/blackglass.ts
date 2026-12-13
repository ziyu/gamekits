import { createUiRuntime } from "@gamekits/ui-core";
import { createNavigationLabAppSession } from "../../../apps/sandbox/src/scenes/navigation-lab/app-session";
import {
  BLACKGLASS_BASIN_SCENARIO,
  createBlackglassRecastNavigationLabBackendProvider
} from "../../../apps/sandbox/src/scenes/navigation-lab/scenarios";

export async function runBlackglass() {
  const backend = createBlackglassRecastNavigationLabBackendProvider();
  const start = performance.now();
  await backend.prepare?.();
  const bakeMs = performance.now() - start;
  const sessions = [];
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const openedAt = performance.now();
    const session = await createNavigationLabAppSession({
      uiRuntime: createUiRuntime(),
      scenario: BLACKGLASS_BASIN_SCENARIO,
      backend
    });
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
      tick(40);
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
        stress
      });
    } finally {
      await session.dispose();
    }
  }
  return { bakeMs, sessions };
}
