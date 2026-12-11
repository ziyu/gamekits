import type {
  PhysicsBackendAdapter,
  PhysicsQuery,
  PhysicsShapeDefinition
} from "@gamekits/physics-core";
const dt = 1000 / 60;
export function spatialContract(backend: PhysicsBackendAdapter) {
  const two = backend.dimension === "2d",
    v = (x: number, y = 0, z = 0) => (two ? { x, y } : { x, y, z }),
    s = backend.createScene({ id: "contract", gravity: v(0) });
  const ball: PhysicsShapeDefinition = two
      ? { type: "circle", radius: 0.5 }
      : { type: "sphere", radius: 0.5 },
    box: PhysicsShapeDefinition = {
      type: "box",
      width: 1,
      height: 2,
      ...(two ? {} : { depth: 1 })
    };
  try {
    const inputs = [
      ["actor", 1, ball],
      ["wall", 3, box],
      ["radar", 5, ball]
    ] as const;
    for (const [id, x, shape] of inputs) {
      s.createBody({ id, kind: "static", position: v(x) });
      s.createCollider({
        id: id + ".co",
        bodyId: id,
        shape,
        sensor: id === "radar",
        filter: { categoryBits: id === "actor" ? 1 : 2, maskBits: 4 }
      });
    }
    s.createBody({ id: "kin", kind: "kinematic", position: v(9) });
    s.createCollider({ id: "offset", bodyId: "kin", shape: ball, offset: { position: v(1) } });
    s.step(dt);
    s.updateBody("kin", { position: v(10) });
    const before = s.getBodyState("kin");
    s.step(dt);
    const after = s.getBodyState("kin");
    s.updateBody(
      "kin",
      { position: v(7), rotation: two ? 0.5 : { x: 0, y: 0.5, z: 0 } },
      { kinematicTransformMode: "teleport" }
    );
    const corrected = s.getBodyState("kin");
    const queries: PhysicsQuery[] = [
      { type: "point", point: v(1) },
      {
        type: "bounds",
        bounds: { min: v(6, 1, 1), max: v(0, -1, -1) },
        options: { includeBodies: ["wall"] }
      },
      {
        type: "bounds",
        bounds: { min: v(-1, -1, -1), max: v(6, 1, 1) },
        options: { filter: { categoryBits: 4, maskBits: 1 } }
      },
      {
        type: "bounds",
        bounds: { min: v(4, -1, -1), max: v(6, 1, 1) },
        options: { triggerInteraction: "exclude" }
      },
      { type: "check", shape: ball, position: v(3) },
      {
        type: "overlap",
        shape: { ...box, width: 10 },
        position: v(3),
        options: { triggerInteraction: "only" }
      },
      {
        type: "overlap",
        shape: { ...box, width: 10 },
        position: v(3),
        options: { includeColliders: ["actor.co", "wall.co"], maxResults: 2 }
      },
      {
        type: "raycast",
        origin: v(0),
        direction: v(3),
        maxDistance: 10,
        options: { mode: "closest", ignoreColliders: ["actor.co"], triggerInteraction: "exclude" }
      },
      {
        type: "raycast",
        origin: v(0),
        direction: v(1),
        maxDistance: 10,
        options: { sort: "distance", ignoreBodies: ["kin"] }
      },
      {
        type: "shape-cast",
        shape: ball,
        position: v(0),
        direction: v(1),
        maxDistance: 9,
        targetDistance: 0.02,
        options: { mode: "closest", ignoreBodies: ["actor"] }
      },
      {
        type: "shape-cast",
        shape: ball,
        position: v(3),
        direction: v(1),
        maxDistance: 0.5,
        stopAtPenetration: false
      }
    ];
    const rows = queries.map((query) => ({ query, hits: s.query(query) }));
    const rejected = [];
    for (const shape of [
      { type: "mesh", assetId: "not-a-geometry-buffer" },
      { type: "custom", backend: "none", props: {} }
    ] as const) {
      try {
        s.createCollider({ shape });
      } catch {
        rejected.push(shape.type);
      }
    }
    try {
      s.query({ type: "shape-cast", shape: ball, direction: v(1), options: { mode: "all" } });
    } catch {
      rejected.push("sweep-all");
    }
    s.updateCollider("actor.co", {
      enabled: false,
      sensor: true,
      filter: { categoryBits: 8, maskBits: 0xffff },
      offset: { position: v(0.75) }
    });
    s.step(dt);
    const disabled = s.query({ type: "point", point: v(1.75) });
    s.updateCollider("actor.co", { enabled: true });
    s.step(dt);
    const enabled = s.query({
      type: "point",
      point: v(1.75),
      options: { triggerInteraction: "only", filter: { categoryBits: 1, maskBits: 8 } }
    });
    const hull: PhysicsShapeDefinition = {
      type: "polygon",
      points: two
        ? [v(-1, -1), v(1, -1), v(0, 1)]
        : [v(-1, -1, -1), v(1, -1, -1), v(0, 1, 0), v(0, 0, 1)]
    };
    s.createCollider({ id: "hull", shape: hull, offset: { position: v(20) } });
    s.createCollider({
      id: "line",
      shape: { type: "polyline", points: [v(-1), v(1)] },
      offset: { position: v(25) }
    });
    s.step(dt);
    const shapes = [
      s.query({ type: "point", point: v(20) }),
      s.query({ type: "overlap", shape: ball, position: v(25) }),
      s.query({ type: "overlap", shape: hull, position: v(3) })
    ];
    s.destroyCollider("wall.co");
    s.destroyBody("radar");
    s.createBody({ id: "radar", kind: "static", position: v(80) });
    s.step(dt);
    const retired = s.query({ type: "raycast", origin: v(2), direction: v(1), maxDistance: 4 });
    s.createBody({
      id: "locked",
      kind: "dynamic",
      lockedAxes: two ? ["y", "rotation"] : ["y", "rx", "rz"]
    });
    s.createCollider({ id: "locked.co", bodyId: "locked", shape: ball });
    s.step(dt);
    s.applyBodyCommand!({
      type: "linear-impulse",
      bodyId: "locked",
      impulse: v(1, 3, 1),
      point: v(0, 1)
    });
    s.step(dt);
    const locked = s.getBodyState("locked");
    s.updateBody("locked", { sleeping: true });
    const sleeping = s.getBodyState("locked")!.sleeping;
    s.applyBodyCommand!({
      type: "linear-impulse",
      bodyId: "locked",
      impulse: v(1),
      wake: "preserve"
    });
    const preserved = s.getBodyState("locked")!.sleeping;
    s.updateBody("locked", { sleeping: false });
    return {
      rows,
      before,
      after,
      corrected,
      rejected,
      disabled,
      enabled,
      shapes,
      retired,
      locked,
      sleeping,
      preserved,
      woken: !s.getBodyState("locked")!.sleeping
    };
  } finally {
    s.dispose();
  }
}

export function contactIsland(backend: PhysicsBackendAdapter, native: boolean) {
  const d = backend.dimension,
    two = d === "2d",
    v = (x: number, y: number) => (two ? { x, y } : { x, y, z: 0 }),
    s = backend.createScene({ id: "stack", gravity: v(0, -9.81) });
  try {
    s.createBody({ id: "floor", kind: "static", position: v(0, -0.1) });
    s.createCollider({
      id: "deck",
      bodyId: "floor",
      shape: { type: "box", width: 20, height: 0.2, ...(two ? {} : { depth: 8 }) }
    });
    for (let i = 0; i < 3; i++) {
      s.createBody({
        id: `b${i}`,
        kind: "dynamic",
        position: v(0, i + 0.5),
        continuousCollisionDetection: true
      });
      s.createCollider({
        id: `c${i}`,
        bodyId: `b${i}`,
        shape: { type: "box", width: 1, height: 1, ...(two ? {} : { depth: 1 }) }
      });
    }
    for (let i = 0; i < 32; i++) s.step(dt);
    const active = s.snapshot().activeContactCount;
    if (active < 3) throw Error("no persistent contact island");
    const cp = s.captureCheckpoint!();
    const branch = () => {
      s.applyBodyCommand!({ type: "linear-impulse", bodyId: "b1", impulse: v(0.3, 0.1) });
      const rows = [];
      for (let i = 1; i <= 24; i++) {
        const frame = s.step(dt);
        rows.push({
          tick: i,
          bodies: ["b0", "b1", "b2"].map((id) => s.getBodyState(id)),
          events: frame.contacts
        });
      }
      return rows;
    };
    const first = branch();
    const current = s.getBodyState("b1");
    const rejected = [];
    const bytes = (cp.payload as { bytes: Uint8Array }).bytes;
    for (const which of ["foreign", "wrong-scene", "truncated", "metadata", "solver", "checksum"]) {
      let bad = { ...cp };
      if (which === "foreign") bad.backend = "invalid";
      else if (which === "wrong-scene") bad.sceneId = "elsewhere";
      else if (!native && (which === "metadata" || which === "checksum")) {
        const p = cp.payload as { nextBodyId: number; integrity: number };
        bad.payload =
          which === "metadata"
            ? { ...p, nextBodyId: p.nextBodyId + 1 }
            : { ...p, integrity: p.integrity ^ 1 };
      } else {
        const corrupt = which === "truncated" ? bytes.slice(0, 13) : bytes.slice();
        const i =
          which === "metadata" ? 15 : which === "solver" ? corrupt.length - 9 : corrupt.length - 1;
        corrupt[i] = corrupt[i]! ^ 1;
        bad = {
          ...bad,
          byteLength: corrupt.length,
          payload: { ...(cp.payload as object), bytes: corrupt }
        };
      }
      let threw = false;
      try {
        s.restoreCheckpoint!(bad);
      } catch {
        threw = true;
      }
      if (!threw || JSON.stringify(current) !== JSON.stringify(s.getBodyState("b1")))
        throw Error(`non-atomic checkpoint: ${which}`);
      rejected.push(which);
    }
    const postReject = branch();
    s.restoreCheckpoint!(cp);
    const replay = branch(),
      postControl = branch();
    if (
      JSON.stringify(first) !== JSON.stringify(replay) ||
      JSON.stringify(postReject) !== JSON.stringify(postControl)
    )
      throw Error("same-backend contact island drift after rollback or rejected restore");
    return { active, first, rejected, identicalContinuation: true, bytes: cp.byteLength };
  } finally {
    s.dispose();
  }
}
