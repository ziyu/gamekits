import type {
  PhysicsBackendAdapter,
  PhysicsDimension,
  PhysicsScene,
  PhysicsBodyDefinition,
  PhysicsBodyState,
  PhysicsContactEvent,
  PhysicsColliderState,
  PhysicsVector,
  PhysicsSceneConfig,
  PhysicsSceneCheckpoint
} from "@gamekits/physics-core";
import {
  Commands,
  vec,
  rot,
  spin,
  bits,
  clone,
  finite,
  type RapierWorldFactory,
  type BridgeTiming
} from "./bridge";
import { spatialQuery } from "./query";
import { shapeWords, axesMask } from "./shape";

type NativeStats = { lastStep: BridgeTiming };
type Body = {
  slot: number;
  kind: PhysicsBodyDefinition["kind"];
  userData?: Record<string, unknown>;
};
type Collider = { slot: number; state: PhysicsColliderState };
type Checkpoint = {
  sceneId: string;
  bodyId: number;
  colliderId: number;
  next: number;
  active: number;
  bodies: [string, Body][];
  colliders: [string, Collider][];
};
export function createNativeRapierBackend(
  dim: PhysicsDimension,
  World: RapierWorldFactory,
  groupNames?: Readonly<Record<string, number>>
): PhysicsBackendAdapter<NativeStats> {
  const backend = `rapier-native-${dim}`;
  return {
    id: backend,
    kind: backend,
    dimension: dim,
    capabilities: () => ({
      dimension: dim,
      bodies: true,
      colliders: true,
      sensors: true,
      queries: ["point", "raycast", "shape-cast", "overlap", "check", "bounds"],
      deterministic: false,
      checkpoints: { captureRestore: true, fullScene: true, deterministicReplay: true },
      bodyCommands: {
        linearImpulse: true,
        angularImpulse: true,
        applicationPoint: true,
        wakePolicy: true
      },
      custom: { shapes: "ball,box,capsule,polygon,polyline", lockedAxes: true }
    }),
    createScene: (config) => open(config ?? {})
  };
  function open(config: PhysicsSceneConfig): PhysicsScene<NativeStats> {
    if (config.dimension && config.dimension !== dim)
      throw Error("physics.native: dimension mismatch");
    const id = config.id ?? `${backend}.scene`,
      gravity = config.gravity ?? (dim === "2d" ? { x: 0, y: -9.81 } : { x: 0, y: -9.81, z: 0 });
    const world = new World(dim === "2d" ? 2 : 3, ...vec(dim, gravity)),
      ops = new Commands(),
      queryBuffer = new Commands(),
      bodies = new Map<string, Body>(),
      colliders = new Map<string, Collider>(),
      bySlot = new Map<number, PhysicsColliderState>(),
      rows = new Map<number, number>();
    const materials = new Map((config.materialDefinitions ?? []).map((m) => [m.id, m]));
    if (materials.size !== (config.materialDefinitions ?? []).length) {
      world.dispose();
      throw Error("physics.native: duplicate material");
    }
    let next = 1,
      bodyId = 1,
      colliderId = 1,
      active = 0,
      dead = false,
      topology = true,
      frame: Float32Array<ArrayBufferLike> = new Float32Array();
    const lastStep: BridgeTiming = {
      calls: 0,
      commandBytes: 0,
      resultBytes: 0,
      solverMs: 0,
      callMs: 0
    };
    const slot = () => {
      if (next >= 16777216) throw Error("physics.native: slot capacity exceeded");
      return next++;
    };
    function check() {
      if (dead) throw Error("physics.scene_disposed");
    }
    function advance(ms?: number) {
      check();
      const cmd = ops.take();
      lastStep.calls++;
      const t = performance.now(),
        bytes = world.advance(cmd, ms),
        end = performance.now();
      frame = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
      if (frame[0] !== 1) throw Error("physics.native: wrong frame ABI");
      const count = frame[1]!,
        start = 3 + 15 * count;
      if (topology) {
        rows.clear();
        for (let i = 3; i < start; i += 15) rows.set(frame[i]!, i + 1);
        topology = false;
      }
      const contacts: PhysicsContactEvent[] = [];
      for (let i = start; i < frame.length; i += 3) {
        const a = bySlot.get(frame[i]!),
          b = bySlot.get(frame[i + 1]!);
        if (!a || !b) throw Error("physics.native: invalid contact slot");
        const enter = !!frame[i + 2],
          sensor = a.sensor || b.sensor;
        active += enter ? 1 : -1;
        contacts.push({
          phase: enter ? "enter" : "exit",
          kind: sensor ? "trigger" : "contact",
          colliderA: a.id,
          colliderB: b.id,
          ...(a.bodyId ? { bodyA: a.bodyId } : {}),
          ...(b.bodyId ? { bodyB: b.bodyId } : {}),
          sensor
        });
      }
      active = Math.max(active, 0);
      if (ms !== undefined) {
        lastStep.commandBytes = cmd.byteLength;
        lastStep.resultBytes = bytes.byteLength;
        lastStep.solverMs = frame[2]!;
        lastStep.callMs = end - t;
      }
      return contacts;
    }
    function flush() {
      if (ops.size) advance();
    }
    function vector(x: number, y: number, z: number): PhysicsVector {
      return dim === "2d" ? { x, y } : { x, y, z };
    }
    function bodyState(key: string): PhysicsBodyState | undefined {
      const b = bodies.get(key);
      if (!b) return;
      flush();
      const i = rows.get(b.slot)!;
      return {
        id: key,
        kind: b.kind,
        position: vector(frame[i]!, frame[i + 1]!, frame[i + 2]!),
        linearVelocity: vector(frame[i + 3]!, frame[i + 4]!, frame[i + 5]!),
        rotation:
          dim === "2d"
            ? frame[i + 8]!
            : { x: frame[i + 6]!, y: frame[i + 7]!, z: frame[i + 8]!, w: frame[i + 9]! },
        angularVelocity:
          dim === "2d" ? frame[i + 12]! : vector(frame[i + 10]!, frame[i + 11]!, frame[i + 12]!),
        sleeping: !!frame[i + 13],
        ...(b.userData ? { userData: clone(b.userData) } : {})
      };
    }
    const combine = (s?: string) => ["average", "min", "multiply", "max"].indexOf(s ?? "average");
    return {
      id,
      createBody(b) {
        check();
        const key = b.id ?? `body-${bodyId++}`;
        if (bodies.has(key)) throw Error("physics.body_duplicate");
        const n = slot();
        const userData = b.userData ? clone(b.userData) : undefined;
        ops.put(
          1,
          n,
          { static: 0, dynamic: 1, kinematic: 2 }[b.kind],
          ...vec(dim, b.position),
          ...rot(dim, b.rotation),
          ...vec(dim, b.linearVelocity),
          ...spin(dim, b.angularVelocity),
          finite(b.gravityScale ?? 1),
          finite(b.damping?.linear ?? 0),
          finite(b.damping?.angular ?? 0),
          Number(b.continuousCollisionDetection ?? false),
          axesMask(dim, b.lockedAxes)
        );
        bodies.set(key, {
          slot: n,
          kind: b.kind,
          ...(userData !== undefined ? { userData } : {})
        });
        topology = true;
        return key;
      },
      updateBody(key, p, o) {
        check();
        const b = bodies.get(key);
        if (!b) throw Error("physics.body_missing");
        const n = b.slot,
          target = o?.kinematicTransformMode === "teleport" ? 0 : 1;
        if (p.position) ops.put(5, n, ...vec(dim, p.position), target);
        if (p.rotation !== undefined) ops.put(6, n, ...rot(dim, p.rotation), target);
        if (p.linearVelocity) ops.velocity(n, p.linearVelocity, dim);
        if (p.angularVelocity !== undefined) ops.put(8, n, ...spin(dim, p.angularVelocity));
        if (p.gravityScale !== undefined) ops.put(9, n, finite(p.gravityScale));
        if (p.sleeping !== undefined) ops.put(10, n, +p.sleeping);
        if (p.userData) b.userData = clone(p.userData);
      },
      applyBodyCommand(c) {
        check();
        const b = bodies.get(c.bodyId);
        if (!b || b.kind !== "dynamic")
          return {
            status: b ? "body-kind-mismatch" : "body-missing",
            bodyId: c.bodyId,
            commandType: c.type
          };
        const wake = Number(c.wake !== "preserve");
        try {
          if (c.type === "linear-impulse") {
            const v = vec(dim, c.impulse);
            if (c.point) ops.put(12, b.slot, ...v, ...vec(dim, c.point), wake);
            else ops.put(11, b.slot, ...v, wake);
          } else ops.put(13, b.slot, ...spin(dim, c.impulse), wake);
        } catch (e) {
          return {
            status: "invalid-command",
            bodyId: c.bodyId,
            commandType: c.type,
            reason: String(e)
          };
        }
        return { status: "applied", bodyId: c.bodyId, commandType: c.type };
      },
      destroyBody(key) {
        check();
        const b = bodies.get(key);
        if (!b) return;
        ops.put(3, b.slot);
        bodies.delete(key);
        for (const [k, c] of colliders)
          if (c.state.bodyId === key) {
            colliders.delete(k);
            bySlot.delete(c.slot);
          }
        topology = true;
      },
      createCollider(c) {
        check();
        const key = c.id ?? `collider-${colliderId++}`;
        if (colliders.has(key)) throw Error("physics.collider_duplicate");
        const parent = c.bodyId === undefined ? 0 : bodies.get(c.bodyId)?.slot;
        if (parent === undefined) throw Error("physics.body_missing");
        const shape = shapeWords(dim, c.shape);
        const mat = c.material ? materials.get(c.material) : undefined;
        if (c.material && !mat) throw Error("physics.native: unknown material");
        const n = slot();
        const state = { ...clone(c), id: key, enabled: true, sensor: c.sensor ?? false };
        ops.put(2, n, parent);
        for (const word of shape) ops.put(word);
        ops.put(
          +(c.sensor ?? false),
          ...bits(c.filter, groupNames),
          ...vec(dim, c.offset?.position),
          ...rot(dim, c.offset?.rotation),
          finite(mat?.friction ?? 0.5),
          finite(mat?.restitution ?? 0),
          finite(mat?.density ?? 1),
          combine(mat?.combine?.friction),
          combine(mat?.combine?.restitution)
        );
        colliders.set(key, { slot: n, state });
        bySlot.set(n, state);
        return key;
      },
      updateCollider(key, p) {
        check();
        const rec = colliders.get(key);
        if (!rec) throw Error("physics.collider_missing");
        const n = rec.slot;
        if (p.enabled !== undefined) ops.put(14, n, +p.enabled);
        if (p.sensor !== undefined) ops.put(15, n, +p.sensor);
        if (p.filter) ops.put(16, n, ...bits(p.filter, groupNames));
        if (p.offset) {
          p = { ...p, offset: { ...rec.state.offset, ...p.offset } };
          ops.put(17, n, ...vec(dim, p.offset?.position), ...rot(dim, p.offset?.rotation));
        }
        Object.assign(rec.state, clone(p));
      },
      destroyCollider(key) {
        check();
        const c = colliders.get(key);
        if (c) {
          ops.put(4, c.slot);
          colliders.delete(key);
          bySlot.delete(c.slot);
        }
      },
      step(deltaMs) {
        if (finite(deltaMs) < 0) throw Error("physics.native: negative dt");
        return { deltaMs, contacts: advance(deltaMs), diagnostics: [] };
      },
      getBodyState: bodyState,
      getColliderState(key) {
        const c = colliders.get(key);
        return c ? clone(c.state) : undefined;
      },
      query(q) {
        check();
        flush();
        lastStep.calls++;
        return spatialQuery(world, dim, q, bySlot, bodies, colliders, queryBuffer, groupNames);
      },
      snapshot: () => ({
        id,
        backend,
        dimension: dim,
        gravity: { ...gravity },
        bodyCount: bodies.size,
        colliderCount: colliders.size,
        activeContactCount: active,
        disposed: dead
      }),
      captureCheckpoint() {
        check();
        flush();
        lastStep.calls++;
        const p: Checkpoint = {
          sceneId: id,
          next,
          bodyId,
          colliderId,
          active,
          bodies: [...bodies],
          colliders: [...colliders]
        };
        const bytes = world.capture(JSON.stringify(p));
        return { backend, sceneId: id, byteLength: bytes.length, payload: { version: 2, bytes } };
      },
      restoreCheckpoint(cp: PhysicsSceneCheckpoint) {
        check();
        const payload = cp.payload as { version: number; bytes: Uint8Array };
        if (
          cp.backend !== backend ||
          cp.sceneId !== id ||
          payload?.version !== 2 ||
          !(payload.bytes instanceof Uint8Array) ||
          payload.bytes.length !== cp.byteLength ||
          cp.byteLength < 16
        )
          throw Error("physics.native: incompatible checkpoint");
        const bytes = payload.bytes,
          len = new DataView(bytes.buffer, bytes.byteOffset + 8, 4).getUint32(0, true);
        if (len > bytes.length - 16) throw Error("physics.native: invalid checkpoint header");
        const p: Checkpoint = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + len)));
        if (p.sceneId !== id || !Array.isArray(p.bodies) || !Array.isArray(p.colliders))
          throw Error("physics.native: mismatched checkpoint metadata");
        const savedBodies = new Map(p.bodies),
          savedColliders = new Map(p.colliders);
        // All decoding and validation precedes mutation. Rust verifies the checksum and deserializes a candidate world before swapping.
        lastStep.calls++;
        world.restore(bytes);
        ops.size = 0;
        next = p.next;
        bodyId = p.bodyId;
        colliderId = p.colliderId;
        active = p.active;
        bodies.clear();
        colliders.clear();
        bySlot.clear();
        for (const [k, b] of savedBodies) bodies.set(k, b);
        for (const [k, c] of savedColliders) {
          colliders.set(k, c);
          bySlot.set(c.slot, c.state);
        }
        topology = true;
        advance();
      },
      native: () => ({ lastStep }),
      dispose() {
        if (dead) return;
        dead = true;
        bodies.clear();
        colliders.clear();
        bySlot.clear();
        rows.clear();
        ops.release();
        queryBuffer.release();
        frame = new Float32Array();
        world.dispose();
      }
    };
  }
}
