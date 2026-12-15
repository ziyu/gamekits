import type { AiLabAppSession } from "../src/scenes/ai-lab/app-session";
import type { AiLabSnapshot } from "../src/scenes/ai-lab/types";
import type { MultiplayerProjectileWeaponId } from "../src/scenes/multiplayer-projectile-lab/arsenal";
import type { MultiplayerProjectileLabRuntime } from "../src/scenes/multiplayer-projectile-lab/runtime";
import type { NavigationLabAppSession } from "../src/scenes/navigation-lab/app-session";
import type { NavigationLabSnapshot } from "../src/scenes/navigation-lab/types";

function aiFrame(value: AiLabSnapshot) {
  return {
    elapsed: value.elapsed,
    paused: value.paused,
    population: value.population,
    foodRemaining: value.foodRemaining,
    waterRemaining: value.waterRemaining,
    animals: value.animals,
    obstacles: value.obstacles,
    resources: value.resources,
    selectedId: value.selectedId,
    currentTask: value.selectedAgent?.task,
    goals: value.goals,
    capabilities: value.capabilities,
    forestAlert: value.forestAlert,
    events: value.events
  };
}

export function replayAiLab(
  session: Pick<AiLabAppSession, "scene"> & { tick(delta: number): void }
) {
  const { scene } = session;
  const tick = (count: number) => {
    for (let i = 0; i < count; i++) session.tick(16);
  };
  scene.selectAnimal("dandelion");
  tick(60);
  scene.togglePaused();
  const paused = aiFrame(scene.snapshot());
  tick(4);
  if (scene.snapshot().elapsed !== paused.elapsed) throw new Error("AI Lab advanced while paused");
  scene.step();
  tick(1);
  const stepped = aiFrame(scene.snapshot());
  if (stepped.elapsed !== paused.elapsed + 250) throw new Error("AI Lab single step lost 250ms");
  scene.scatterFood();
  scene.makeRain();
  const barrier = stepped.obstacles.find(({ kind }) => kind === "fallen-log");
  if (!barrier) throw new Error("AI Lab fallen log is missing");
  scene.toggleProbeBarrier(barrier.id);
  scene.toggleForestAlert();
  scene.saveCheckpoint();
  const saved = aiFrame(scene.snapshot());
  scene.togglePaused();
  tick(210);
  const alerted = aiFrame(scene.snapshot());
  const log = scene.exportSelectedBehaviorLog();
  if (!log || log.samples.length < 2 || log.animal.id !== "dandelion") {
    throw new Error("AI Lab selected behavior log is missing");
  }
  scene.restoreCheckpoint();
  const restored = aiFrame(scene.snapshot());
  const restoredPositions = restored.animals.map(({ id, x, y, hunger, thirst }) => [
    id,
    x,
    y,
    hunger,
    thirst
  ]);
  const savedPositions = saved.animals.map(({ id, x, y, hunger, thirst }) => [
    id,
    x,
    y,
    hunger,
    thirst
  ]);
  if (
    restored.capabilities.checkpoint.restoreCount !== 1 ||
    JSON.stringify(restoredPositions) !== JSON.stringify(savedPositions) ||
    JSON.stringify(restored.resources) !== JSON.stringify(saved.resources)
  ) {
    throw new Error("AI Lab checkpoint failed to restore");
  }
  scene.setStressMaxAnimals(128);
  scene.startStressTest();
  tick(96);
  const active = scene.snapshot().stress;
  scene.stopStressTest();
  const stopped = scene.snapshot().stress;
  return { paused, stepped, saved, alerted, restored, log, stress: { active, stopped } };
}

function navigationFrame(value: NavigationLabSnapshot) {
  const { navigation } = value;
  return {
    tick: value.tick,
    start: value.start,
    goal: value.goal,
    status: value.lastResult,
    activeRoutes: value.activeRoutes,
    agents: value.agents.slice(0, 12),
    fieldVectors: value.fieldVectors,
    release: value.releasedSample,
    gateBlocked: value.gateBlocked,
    ridgeBlocked: value.ridgeBlocked,
    swampMode: value.swampMode,
    portalEnabled: value.portalEnabled,
    obstacle: value.lastObstacleResult,
    backend: navigation.backend,
    retainedRoutes: navigation.retainedRoutes,
    pendingRequests: navigation.pendingRequests,
    burst: value.burst,
    trace: value.traces.map(({ kind, requestId, revision }) => ({ kind, requestId, revision }))
  };
}

export function replayNavigationLab(
  session: Pick<NavigationLabAppSession, "scene" | "scenario" | "backend"> & {
    tick(delta: number, now: number): void;
  }
) {
  const { scene, scenario } = session;
  let elapsed = 0;
  const tick = (count = 1) => {
    for (let i = 0; i < count; i++) session.tick(16, (elapsed += 16));
    return navigationFrame(scene.snapshot());
  };
  scene.setProfile("profile.hauler");
  scene.requestPath();
  const initial = tick();
  scene.repeatLastRequest();
  const cached = tick();
  scene.setPointMode("start");
  scene.placePoint({ x: scenario.start.x + 0.15, y: scenario.start.y + 0.1 });
  scene.setPointMode("goal");
  scene.placePoint({ x: scenario.goal.x - 0.2, y: scenario.goal.y - 0.1 });
  scene.requestPath();
  const moved = tick();
  scene.toggleGate();
  scene.requestPath();
  const gated = tick();
  scene.runLockdown();
  const blocked = tick();
  scene.togglePortal();
  scene.requestField();
  const recovered = tick(20);
  scene.releaseRoute();
  const released = tick();
  scene.cancelProbe();
  const cancelled = tick();
  scene.reset();
  scene.runBurst(18);
  const burst = tick(20);
  scene.runStress(250);
  const stressFrame = tick(40);
  const stress = scene.snapshot().stress;
  scene.stopStress();
  const stopped = tick();
  if (
    initial.status?.status !== "complete" ||
    cached.status?.status !== "complete" ||
    cached.status.cache !== "hit" ||
    recovered.status?.status !== "complete" ||
    released.retainedRoutes !== 0 ||
    cancelled.status?.status !== "cancelled" ||
    burst.burst?.pending !== 0 ||
    stress?.activeAgents !== 250 ||
    stopped.retainedRoutes !== 0
  ) {
    throw new Error(
      `${scenario.id}/${session.backend.id}: ${JSON.stringify({ initial: initial.status?.status, cached: cached.status?.status, blocked: blocked.status?.status, recovered: recovered.status?.status, cancelled: cancelled.status?.status, burst: burst.burst, stress })}`
    );
  }
  return {
    initial,
    cached,
    moved,
    gated,
    blocked,
    recovered,
    released,
    cancelled,
    burst,
    stressFrame,
    stress,
    stopped
  };
}

const engagements: ReadonlyArray<
  readonly [MultiplayerProjectileWeaponId, string, boolean, number]
> = [
  ["pulse-carbine", "target.gunner", false, 400],
  ["pulse-carbine", "target.gunner", true, 120],
  ["plasma-caster", "target.drone", false, 180],
  ["rocket-pod", "target.gunner", false, 240],
  ["scattergun", "target.overwatch", false, 240],
  ["gravity-ricochet", "target.gunner", false, 240],
  ["gravity-ricochet", "target.gunner", true, 180]
];

export async function replayProjectileLab(runtime: MultiplayerProjectileLabRuntime) {
  const cases = [];
  for (const [weapon, target, desync, latency] of engagements) {
    runtime.reset();
    runtime.setLatency(latency);
    runtime.setFaultInjection(desync);
    runtime.selectWeapon(weapon);
    const selected = runtime.snapshot().targets.find(({ id }) => id === target);
    if (!selected || runtime.selectTargetAt(selected.position) !== target)
      throw new Error(`Cannot pick ${target}`);
    await runtime.fire();
    const samples = [];
    for (let step = 1; step <= 240; step++) {
      runtime.update(16);
      await Promise.resolve();
      if ([1, 6, 12, 18, 30, 45, 60, 90, 120, 180, 240].includes(step)) {
        const {
          tick,
          owner,
          authority,
          remote,
          damageDealt,
          matchStatus,
          diagnostics,
          pendingCommands
        } = runtime.snapshot();
        samples.push({
          step,
          tick,
          owner,
          authority,
          remote,
          damageDealt,
          matchStatus,
          diagnostics,
          pendingCommands
        });
      }
    }
    const end = runtime.snapshot();
    if (end.peers !== 3 || !end.shots.length || end.ownerPenetration > 0)
      throw new Error(`Invalid projectile result for ${weapon}`);
    cases.push({ weapon, target, desync, latency, samples, end });
  }
  runtime.reset();
  runtime.setLatency(600);
  runtime.setFaultInjection(false);
  await runtime.fire();
  runtime.update(16);
  const queued = runtime.snapshot().pendingCommands;
  runtime.reset();
  for (let i = 0; i < 60; i++) {
    runtime.update(16);
    await Promise.resolve();
  }
  const reset = runtime.snapshot();
  if (reset.pendingCommands || reset.pendingRecords || reset.shots.length)
    throw new Error("Old generation retained projectile state");
  return { cases, queued, reset };
}
