import { createCombatHandle, createCombatModule } from "@gamekits/combat";
import { createEventBus } from "@gamekits/event-bus";
import { createGame } from "@gamekits/game-runtime";
import { createGasHandle, createGasModule } from "@gamekits/gas";
import {
  createPhysicsHandle,
  createPhysicsModule,
  type PhysicsBackendAdapter
} from "@gamekits/physics-core";
import { createKootaWorld } from "@gamekits/world-koota";
import { createCombatRangeDataRegistry } from "../../../apps/sandbox/src/scenes/combat/data";
import {
  combatRangeRelationshipResolver,
  createCombatRangeBootstrapModule,
  createCombatRangeController,
  createCombatRangePresentationModule,
  createCombatRangeState
} from "../../../apps/sandbox/src/scenes/combat/runtime";

export function combatRange(backend: PhysicsBackendAdapter) {
  const dataRegistry = createCombatRangeDataRegistry(),
    world = createKootaWorld(),
    state = createCombatRangeState(),
    gas = createGasHandle(),
    physics = createPhysicsHandle(),
    combat = createCombatHandle();
  let ms = 0;
  const eventBus = createEventBus({ clock: () => ms });
  const runtime = createGame({
      world,
      eventBus,
      seed: "sandbox-combat-range",
      modules: [
        createGasModule({ dataRegistry, handle: gas }),
        createPhysicsModule({
          backend,
          handle: physics,
          fixedDeltaMs: 1000 / 60,
          maxSubSteps: 4,
          scene: {
            id: "sandbox.combat-range.physics-scene",
            dimension: "2d",
            gravity: { x: 0, y: 0 }
          },
          eventPolicy: { emitContacts: true }
        }),
        createCombatRangeBootstrapModule(state, gas),
        createCombatModule({
          dataRegistry,
          gas,
          physics,
          handle: combat,
          relationshipResolver: combatRangeRelationshipResolver,
          projectileBounds: { min: { x: -7, y: -3.5 }, max: { x: 7, y: 3.5 } },
          limits: {
            maxActiveProjectiles: 64,
            maxCandidatesPerRequest: 32,
            maxTargetsPerRequest: 8,
            recentDeliveryLimit: 64,
            resolvedTicketLimit: 512
          },
          abilityDelivery: {
            onResult({ result }) {
              state.lastResult = result;
            }
          }
        }),
        createCombatRangePresentationModule(state)
      ]
    }),
    scene = createCombatRangeController({ runtime, world, gas, physics, combat, state });
  const tick = () => {
    ms += 1000 / 60;
    runtime.tick(1000 / 60);
  };
  try {
    runtime.start();
    tick();
    const cases = [];
    for (const action of ["melee", "hitscan", "area", "heal", "cover", "projectile"] as const) {
      scene.reset();
      const r = scene.perform(action);
      if (r.status !== "resolved") throw Error(`${action}: ${r.status}`);
      let count = 0;
      while (combat.listProjectiles().length && count++ < 40) tick();
      const s = scene.snapshot();
      cases.push({
        action,
        hits: r.hits.map((h) => h.targetActorId),
        blockedBy: r.blockedBy,
        health: s.objects.filter((o) => o.actorId).map((o) => [o.actorId, o.health]),
        cues: s.cues.map((c) => [c.type, c.targetActorId, c.selectedActorIds]),
        projectiles: s.projectiles,
        projectileTicks: count
      });
    }
    return cases;
  } finally {
    runtime.dispose();
    world.dispose();
  }
}
