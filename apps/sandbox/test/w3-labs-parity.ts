import { createMemoryPlatform } from "@gamekits/platform-web";
import { createUiRuntime } from "@gamekits/ui-core";
import { loadPhysics2d } from "@gamekits/nsh-profile/physics2d";
import { createAiLabAppSession } from "../src/scenes/ai-lab/app-session";
import { createMultiplayerProjectileLabRuntime } from "../src/scenes/multiplayer-projectile-lab/runtime";
import { createNavigationLabAppSession } from "../src/scenes/navigation-lab/app-session";
import { listNavigationLabScenarioProviders } from "../src/scenes/navigation-lab/scenarios";
import { replayAiLab, replayNavigationLab, replayProjectileLab } from "./w3-replay";
import { startSession } from "./running-session";

export async function replayAiLabOnNsh() {
  const session = await startSession(createAiLabAppSession({ uiRuntime: createUiRuntime() }));
  try {
    return replayAiLab(session);
  } finally {
    await session.dispose();
  }
}

export async function replayNavigationLabOnNsh() {
  const results = [];
  for (const scenario of listNavigationLabScenarioProviders()) {
    for (const backend of scenario.backends) {
      // Let the host publish the progress view between backend builds.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const start = performance.now();
      await backend.prepare?.();
      const prepareMs = performance.now() - start;
      const session = await startSession(
        createNavigationLabAppSession({
          platform: createMemoryPlatform(),
          uiRuntime: createUiRuntime(),
          scenario: scenario.definition,
          backend
        })
      );
      try {
        results.push({
          scenario: scenario.definition.id,
          backend: backend.id,
          prepareMs,
          result: replayNavigationLab(session)
        });
      } finally {
        await session.dispose();
      }
    }
  }
  return results;
}

export async function replayProjectileLabOnNsh() {
  const { two: physicsBackend, live } = await loadPhysics2d();
  const before = live?.();
  const runtime = await createMultiplayerProjectileLabRuntime({ physicsBackend, latencyMs: 240 });
  let result;
  try {
    result = await replayProjectileLab(runtime);
  } finally {
    await runtime.dispose();
  }
  const after = live?.();
  if (JSON.stringify(before) !== JSON.stringify(after))
    throw new Error(`Rapier scene leak: ${JSON.stringify({ before, after })}`);
  return { result, before, after };
}
