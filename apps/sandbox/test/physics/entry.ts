import { runPhysicsBodyCommandConformance } from "@gamekits/physics-core/testing";
import {
  loadPhysics as load,
  type SurveyPhysics as PhysicsBackends
} from "@gamekits/nsh-profile/physics";
import { observed } from "../../../../fixtures/nsh-conformance/probes/observe";
import { traverseCourse } from "./character";
import { projectileField } from "./projectile";
import { combatRange } from "./combat";
import {
  contactIsland,
  spatialContract
} from "../../../../fixtures/nsh-conformance/probes/contract";
export const loadPhysics = () =>
  load({ actor: 1, cover: 2, projectile: 4, runner: 1, course: 2, dynamic: 4 });
export type Transfer = Record<string, unknown>;
export async function recordReplay(p: PhysicsBackends, _portable?: Transfer) {
  const native = !!p.live;
  const results: Record<string, unknown> = {},
    measurements: Record<string, unknown> = {};
  const run = async (name: string, fn: () => unknown | Promise<unknown>) => {
    try {
      results[name] = await fn();
    } catch (error) {
      results[name] = {
        error: String(error),
        stack: error instanceof Error ? error.stack : undefined
      };
    }
  };
  for (const b of [p.two, p.three]) {
    await run(`commands-${b.dimension}`, () =>
      runPhysicsBodyCommandConformance({ dimension: b.dimension, createBackend: () => b })
    );
    await run(`spatial-${b.dimension}`, () => spatialContract(b));
    await run(`island-${b.dimension}`, () => contactIsland(b, native));
  }
  for (const [name, b] of [
    ["character", p.three],
    ["combat", p.two],
    ["projectile", p.two]
  ] as const) {
    const view = observed(b, native);
    await run(name, () =>
      name === "character"
        ? traverseCourse(view.adapter)
        : name === "combat"
          ? combatRange(view.adapter)
          : projectileField(view.adapter)
    );
    measurements[name] = view.report();
  }
  const cycles = [];
  for (let i = 0; i < 20; i++) {
    for (const b of [p.two, p.three]) {
      const s = b.createScene();
      try {
        s.createBody({ id: "cycle", kind: "dynamic" });
        s.createCollider({
          bodyId: "cycle",
          shape:
            b.dimension === "2d" ? { type: "circle", radius: 0.2 } : { type: "sphere", radius: 0.2 }
        });
        s.step(1000 / 60);
        const live = p.live?.();
        s.dispose();
        cycles.push({
          cycle: i + 1,
          dimension: b.dimension,
          live,
          after: p.live?.(),
          bodyCount: s.snapshot().bodyCount,
          colliderCount: s.snapshot().colliderCount
        });
      } finally {
        s.dispose();
      }
    }
  }
  return {
    seed: "sandbox-original-physics-v1",
    implementation: p.implementation,
    results,
    measurements,
    cycles
  };
}
