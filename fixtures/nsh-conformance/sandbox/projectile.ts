import type { PhysicsBackendAdapter } from "@gamekits/physics-core";
import {
  createMultiplayerProjectileLabRuntime,
  type MultiplayerProjectileLabRuntime
} from "../../../apps/sandbox/src/scenes/multiplayer-projectile-lab/runtime";
async function advance(lab: MultiplayerProjectileLabRuntime, ms: number) {
  for (let t = 0; t < ms; t += 16) {
    lab.update(Math.min(16, ms - t));
    await Promise.resolve();
  }
}
function view(lab: MultiplayerProjectileLabRuntime) {
  const s = lab.snapshot(),
    d = s.diagnostics;
  return {
    tick: s.tick,
    generation: s.generation,
    peers: s.peers,
    match: s.matchStatus,
    damage: s.damageDealt,
    penetration: s.ownerPenetration,
    pending: [s.pendingCommands, s.pendingRecords],
    targets: s.targets.map((t) => ({ id: t.id, health: t.health, position: t.position })),
    shots: s.shots.map((t) => ({
      id: t.correlationId,
      weapon: t.weaponId,
      target: t.targetId,
      status: t.matchStatus,
      owner: t.owner,
      authority: t.authority,
      remote: t.remote,
      kinematic: t.reconciliation?.status,
      island: t.physicsReconciliation?.status
    })),
    corrected: d.corrected,
    resimulated: d.resimulatedTicks,
    contacts: d.physicsContacts,
    steps: d.physicsSteps,
    checkpoint: d.checkpointBytes > 0,
    sweeps: [d.ownerSweeps, d.authoritySweeps],
    stale: d.stale,
    remoteRecords: d.remoteRecords
  };
}
export async function projectileField(backend: PhysicsBackendAdapter) {
  const lab = await createMultiplayerProjectileLabRuntime({
    physicsBackend: backend,
    latencyMs: 240
  });
  try {
    const records = [];
    for (const [weapon, duration] of [
      ["pulse-carbine", 2500],
      ["plasma-caster", 3500],
      ["rocket-pod", 2500],
      ["scattergun", 2500],
      ["gravity-ricochet", 2600]
    ] as const) {
      lab.reset();
      lab.selectTarget(weapon === "plasma-caster" ? "target.drone" : "target.gunner");
      lab.selectWeapon(weapon);
      await lab.fire();
      await advance(lab, 96);
      records.push({ phase: `${weapon}-predicted`, state: view(lab) });
      await advance(lab, duration - 96);
      records.push({ phase: `${weapon}-settled`, state: view(lab) });
    }
    await advance(lab, 2000);
    const remote = lab.snapshot().diagnostics.remoteRecords;
    await advance(lab, 1000);
    if (lab.snapshot().diagnostics.remoteRecords !== remote)
      throw Error("expired shot published again");
    for (const weapon of ["pulse-carbine", "gravity-ricochet"] as const) {
      lab.reset();
      lab.selectWeapon(weapon);
      lab.setLatency(180);
      lab.setFaultInjection(true);
      await lab.fire();
      await advance(lab, 1800);
      records.push({ phase: `${weapon}-fault`, state: view(lab) });
    }
    lab.setLatency(600);
    lab.reset();
    lab.selectWeapon("pulse-carbine");
    await lab.fire();
    await advance(lab, 50);
    lab.reset();
    await advance(lab, 1000);
    records.push({ phase: "generation-reset", state: view(lab) });
    return records;
  } finally {
    await lab.dispose();
  }
}
