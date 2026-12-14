import { createSeededRng } from "@gamekits/core";
import type {
  PhysicsBackendAdapter,
  PhysicsBodyState,
  PhysicsScene,
  PhysicsVector,
  PhysicsDimension
} from "@gamekits/physics-core";
import type { BridgeTiming } from "../../../packages/physics-rapier-native/src";
import type { SurveyPhysics } from "@gamekits/nsh-profile/physics";
const seed = "f3-rapier-lab/1",
  dt = 1000 / 60;
export interface Portable {
  version: 1;
  seed: string;
  tick: number;
  dimension: PhysicsDimension;
  body: PhysicsBodyState;
}
export type Transfer = Partial<Record<PhysicsDimension, Portable>>;
function vector(dim: PhysicsDimension, x: number, y: number): PhysicsVector {
  return dim === "2d" ? { x, y } : { x, y, z: 0 };
}
function createScene(backend: PhysicsBackendAdapter, saved?: Portable) {
  const dim = backend.dimension,
    v = (x: number, y: number) => vector(dim, x, y),
    s = backend.createScene({ id: `replay.${dim}`, fixedDeltaMs: dt, gravity: v(0, -9.81) });
  try {
    const box = (width: number, height: number) => ({
      type: "box" as const,
      width,
      height,
      ...(dim === "3d" ? { depth: 4 } : {})
    });
    s.createBody({ id: "floor", kind: "static", position: v(0, -0.075) });
    s.createCollider({
      id: "ground",
      bodyId: "floor",
      shape: box(16, 0.15),
      filter: { categoryBits: 1, maskBits: 2 }
    });
    s.createBody({ id: "gate", kind: "static", position: v(0, 1.1) });
    s.createCollider({
      id: "ignored",
      bodyId: "gate",
      shape: box(8, 0.1),
      filter: { categoryBits: 4, maskBits: 4 }
    });
    s.createCollider({
      id: "antenna",
      shape: box(6, 0.1),
      sensor: true,
      offset: { position: v(0, 3.2) },
      filter: { categoryBits: 2, maskBits: 0xffff }
    });
    const x = (createSeededRng(seed).next() - 0.5) * 0.3;
    if (
      saved &&
      (saved.seed !== seed ||
        saved.version !== 1 ||
        saved.dimension !== dim ||
        saved.body.id !== "weight" ||
        saved.tick !== 22)
    )
      throw Error("wrong portable snapshot");
    const b = saved?.body;
    s.createBody({
      id: "weight",
      kind: "dynamic",
      position: b?.position ?? v(x, 2),
      linearVelocity: b?.linearVelocity ?? v(0, -150),
      ...(b?.rotation !== undefined ? { rotation: b.rotation } : {}),
      angularVelocity: b?.angularVelocity ?? (dim === "2d" ? 0.2 : { x: 0.1, y: 0.2, z: 0.1 }),
      userData: { role: "survey-weight" },
      continuousCollisionDetection: true
    });
    s.createCollider({
      id: "weight.shell",
      bodyId: "weight",
      shape: { type: dim === "2d" ? "circle" : "sphere", radius: 0.2 },
      filter: { categoryBits: 2, maskBits: 3 }
    });
    if (b?.sleeping) s.updateBody("weight", { sleeping: true });
    return s;
  } catch (e) {
    s.dispose();
    throw e;
  }
}
function ticks(scene: PhysicsScene, dim: PhysicsDimension, first: number, count: number) {
  const samples = [];
  for (let i = first; i < first + count; i++) {
    let input;
    if (i === 13) {
      input = {
        bodyId: "weight",
        type: "linear-impulse" as const,
        impulse: vector(dim, 0.025, dim === "2d" ? 0.85 : 0.23)
      };
      const r = scene.applyBodyCommand!(input);
      if (r.status !== "applied") throw Error("impulse rejected");
    }
    if (i === 29) {
      input = { bodyId: "weight", type: "velocity", linearVelocity: vector(dim, 0, -140) };
      scene.updateBody(input.bodyId, { linearVelocity: input.linearVelocity });
    }
    const step = scene.step(dt),
      body = scene.getBodyState("weight")!;
    const base = {
      type: "raycast" as const,
      origin: vector(dim, body.position.x, 5),
      direction: vector(dim, 0, -1),
      maxDistance: 10
    };
    const rays = scene.query({
      ...base,
      options: {
        mode: "closest",
        triggerInteraction: "exclude",
        filter: { categoryBits: 1, maskBits: 2 }
      }
    });
    const all = scene.query({ ...base, options: { sort: "distance" } }).map((h) => h.colliderId);
    if (
      rays[0]?.colliderId !== "weight.shell" ||
      body.position.y < -0.01 ||
      !all.includes("ignored") ||
      !all.includes("antenna")
    )
      throw Error(`filter/CCD mismatch tick ${i}: ${JSON.stringify({ body, rays, all })}`);
    samples.push({
      tick: i,
      ...(input ? { input } : {}),
      body,
      events: step.contacts.map((c) => [
        c.phase,
        c.kind,
        c.colliderA,
        c.colliderB,
        c.bodyA,
        c.bodyB
      ]),
      hits: rays.map((h) => ({
        id: h.colliderId,
        bodyId: h.bodyId,
        distance: h.distance,
        normal: h.normal
      })),
      all
    });
  }
  return samples;
}
function replay(backend: PhysicsBackendAdapter, incoming?: Portable) {
  const dim = backend.dimension,
    scene = createScene(backend);
  try {
    const initial = ticks(scene, dim, 1, 12);
    if (!initial.some((f) => f.events.some((e) => e[0] === "enter" && e.includes("ground"))))
      throw Error("no floor contact");
    const cp = scene.captureCheckpoint!(),
      branch = ticks(scene, dim, 13, 10);
    scene.updateCollider("antenna", { enabled: false });
    scene.destroyBody("gate");
    scene.step(dt);
    const q = {
      type: "raycast" as const,
      origin: vector(dim, 0, 5),
      direction: vector(dim, 0, -1),
      maxDistance: 10
    };
    if (scene.getColliderState("ignored") || scene.query(q).some((h) => h.colliderId === "antenna"))
      throw Error("collider removal or disable failed");
    let rejected = false;
    try {
      scene.restoreCheckpoint!({ ...cp, backend: "incompatible" });
    } catch {
      rejected = true;
    }
    if (!rejected) throw Error("accepted foreign checkpoint");
    scene.restoreCheckpoint!(cp);
    if (!scene.getColliderState("ignored") || !scene.getColliderState("antenna")?.enabled)
      throw Error("checkpoint lost topology");
    const restored = ticks(scene, dim, 13, 10);
    const snapshot: Portable = {
      version: 1,
      seed,
      tick: 22,
      dimension: dim,
      body: scene.getBodyState("weight")!
    };
    if (snapshot.body.position.y < 0.6) throw Error("portable boundary must be airborne");
    const continuous = ticks(scene, dim, 23, 20),
      reopened = createScene(backend, incoming ?? snapshot);
    try {
      return {
        initial,
        checkpointBytes: cp.byteLength,
        checkpointBackend: cp.backend,
        branch,
        restored,
        snapshot,
        continuous,
        portable: ticks(reopened, dim, 23, 20),
        loaded: incoming ?? snapshot
      };
    } finally {
      reopened.dispose();
    }
  } finally {
    scene.dispose();
  }
}
function quantiles(v: number[]) {
  const s = [...v].sort((a, b) => a - b);
  return { p50: s[Math.ceil(s.length * 0.5) - 1], p95: s[Math.ceil(s.length * 0.95) - 1] };
}
function benchmark(backend: PhysicsBackendAdapter, native: boolean, count: number) {
  const d = backend.dimension,
    v = (x: number, y: number) => vector(d, x, y),
    s = backend.createScene({ gravity: v(0, -9.81) });
  try {
    s.createBody({ id: "bench-floor", kind: "static", position: v(0, -0.1) });
    s.createCollider({
      bodyId: "bench-floor",
      shape: { type: "box", width: count * 3, height: 0.2, ...(d === "3d" ? { depth: 4 } : {}) }
    });
    const ids = Array.from({ length: count }, (_, i) => `b${i}`);
    for (const [i, id] of ids.entries()) {
      s.createBody({ id, kind: "dynamic", position: v(i - count / 2, 0.31) });
      s.createCollider({
        bodyId: id,
        shape: { type: d === "2d" ? "circle" : "sphere", radius: 0.3 }
      });
    }
    for (let i = 0; i < 32; i++) s.step(dt);
    const fixed = [],
      bridge = [],
      solver = [],
      diag = native ? (s.native!() as { lastStep: BridgeTiming }) : undefined;
    const drive = [{ linearVelocity: v(0.03, 0) }, { linearVelocity: v(-0.03, 0) }];
    let bridgeCalls = 0;
    for (let i = 0; i < 32; i++) {
      const start = performance.now();
      let call = 0,
        solve = 0;
      for (let j = 0; j < 32; j++) {
        const before = diag?.lastStep.calls ?? 0;
        for (const id of ids) s.updateBody(id, drive[(i + j) % 2]!);
        s.step(dt);
        if (diag) {
          bridgeCalls = diag.lastStep.calls - before;
          call += diag.lastStep.callMs;
          solve += diag.lastStep.solverMs;
          if (bridgeCalls !== 1) throw Error("per-body bridge call");
        }
      }
      fixed.push((performance.now() - start) / 32);
      if (diag) {
        bridge.push(call / 32);
        solver.push(solve / 32);
      }
    }
    return {
      dynamicBodies: count,
      bodies: count + 1,
      warmupTicks: 32,
      blockSize: 32,
      fixedMs: quantiles(fixed),
      nativeCallMs: diag ? quantiles(bridge) : null,
      solverMs: diag ? quantiles(solver) : null,
      bridgeCalls,
      commandBytes: diag?.lastStep.commandBytes ?? null,
      resultBytes: diag?.lastStep.resultBytes ?? null,
      samples: { fixed, bridge, solver }
    };
  } finally {
    s.dispose();
  }
}
export function recordReplay(backends: SurveyPhysics, input: Transfer) {
  const runs = [],
    resources = [];
  for (const backend of [backends.two, backends.three]) {
    const dim = backend.dimension;
    const run = replay(backend, input[dim]);
    const benchmarkRows = [1, 16, 64].map((n) => benchmark(backend, !!backends.live, n));
    const baseline = backends.live?.();
    for (let i = 0; i < 20; i++) {
      const s = createScene(backend);
      let before, live;
      try {
        s.step(dt);
        before = s.snapshot();
        live = backends.live?.();
      } finally {
        s.dispose();
      }
      const after = s.snapshot(),
        released = backends.live?.();
      if (
        before.bodyCount !== 3 ||
        before.colliderCount !== 4 ||
        after.bodyCount !== 0 ||
        after.colliderCount !== 0 ||
        !after.disposed ||
        (released && JSON.stringify(baseline) !== JSON.stringify(released))
      )
        throw Error("scene did not release");
      resources.push({
        dim,
        cycle: i + 1,
        owned: [before.bodyCount, before.colliderCount],
        released: [after.bodyCount, after.colliderCount],
        live,
        after: released
      });
    }
    runs.push({ dim, ...run, bench: benchmarkRows });
  }
  return { seed, dt, implementation: backends.implementation, runs, resources };
}
