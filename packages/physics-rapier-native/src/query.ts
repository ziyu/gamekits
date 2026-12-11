import type {
  PhysicsColliderState,
  PhysicsDimension,
  PhysicsQuery,
  PhysicsQueryResult,
  PhysicsVector
} from "@gamekits/physics-core";
import { bits, Commands, finite, rot, vec, type RapierWorldPort } from "./bridge";
import { shapeWords } from "./shape";
type SlotMap = ReadonlyMap<string, { slot: number }>;
function list(out: Commands, ids: readonly string[] | undefined, slots: SlotMap) {
  if (!ids) {
    out.put(-1);
    return;
  }
  out.put(ids.length);
  for (const id of ids) out.put(slots.get(id)?.slot ?? 0xffffff);
}
export function spatialQuery(
  world: RapierWorldPort,
  dim: PhysicsDimension,
  q: PhysicsQuery,
  bySlot: ReadonlyMap<number, PhysicsColliderState>,
  bodies: SlotMap,
  colliders: SlotMap,
  out: Commands,
  names?: Readonly<Record<string, number>>
): PhysicsQueryResult[] {
  out.size = 0;
  const o = q.options ?? {},
    f = o.filter ?? q.filter,
    mode = o.mode ?? (q.type === "shape-cast" ? "closest" : "all");
  if (q.type === "shape-cast" && mode === "all")
    throw Error("Rapier shape cast supports any/closest mode only");
  const trigger = o.triggerInteraction ?? (q.includeSensors === false ? "exclude" : "include");
  const bounded = q.type === "bounds",
    ray = q.type === "raycast",
    sweep = q.type === "shape-cast";
  const opcode = ray
    ? mode === "all"
      ? 0
      : 1
    : q.type === "point"
      ? 2
      : bounded
        ? 3
        : sweep
          ? 5
          : 4;
  const limit =
    mode === "any" || mode === "closest"
      ? 1
      : Math.min(
          q.type === "check" ? 1 : 0xffffff,
          Math.max(0, Math.trunc(o.maxResults ?? 0xffffff))
        );
  if (limit === 0) return [];
  // Web's conservative AABB API applies only the adapter predicate: no trigger flags.
  const group = bits(f, names);
  out.put(
    opcode,
    limit,
    bounded ? 0 : trigger === "exclude" ? 1 : trigger === "only" ? 2 : 0,
    ...group
  );
  list(out, o.includeBodies, bodies);
  list(out, o.ignoreBodies, bodies);
  list(out, o.includeColliders, colliders);
  if (f?.collidesWith || f?.groups || bounded) {
    const denied = new Set(o.ignoreColliders ?? []);
    for (const c of bySlot.values()) {
      const cf = c.filter;
      if (
        (f?.collidesWith && cf?.groups && !cf.groups.some((n) => f.collidesWith!.includes(n))) ||
        (f?.groups && cf?.collidesWith && !f.groups.some((n) => cf.collidesWith!.includes(n))) ||
        (bounded &&
          (((f?.maskBits ?? 65535) & (cf?.categoryBits ?? 65535)) === 0 ||
            ((cf?.maskBits ?? 65535) & (f?.categoryBits ?? 65535)) === 0))
      )
        denied.add(c.id);
    }
    list(out, [...denied], colliders);
  } else list(out, o.ignoreColliders, colliders);
  let origin: readonly number[] = [],
    direction: readonly number[] = [],
    max = Infinity;
  if (ray || sweep) {
    direction = vec(dim, q.direction);
    const len = Math.hypot(...direction);
    if (len <= 1e-9) throw Error("physics.native: zero query direction");
    direction = direction.map((v) => v / len);
    max = q.maxDistance ?? Infinity;
  }
  if (ray) {
    origin = vec(dim, q.origin);
    out.put(...origin, ...direction, max, +(q.solid ?? true));
  } else if (q.type === "point") out.put(...vec(dim, q.point));
  else if (bounded) {
    const a = vec(dim, q.bounds.min),
      b = vec(dim, q.bounds.max);
    out.put(...a.map((v, i) => (v + b[i]!) / 2), ...a.map((v, i) => Math.abs(v - b[i]!) / 2));
  } else {
    out.put(...vec(dim, q.position), ...rot(dim, q.rotation));
    const words = shapeWords(dim, q.shape);
    for (const word of words) out.put(word);
    if (sweep)
      out.put(...direction, max, finite(q.targetDistance ?? 0), +(q.stopAtPenetration ?? true));
  }
  const bytes = world.query(out.take()),
    hits = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4),
    results: PhysicsQueryResult[] = [];
  const v = (x: number, y: number, z: number): PhysicsVector =>
    dim === "2d" ? { x, y } : { x, y, z };
  for (let i = 0; i < hits.length; ) {
    const c = bySlot.get(hits[i++]!)!;
    const hit: PhysicsQueryResult = {
      colliderId: c.id,
      ...(c.bodyId !== undefined ? { bodyId: c.bodyId } : {}),
      sensor: c.sensor,
      distance: 0
    };
    if (ray || sweep) {
      const t = hits[i++]!;
      hit.distance = t;
      if (Number.isFinite(max)) hit.fraction = t / max;
      if (ray)
        hit.point = v(
          origin[0]! + direction[0]! * t,
          origin[1]! + direction[1]! * t,
          origin[2]! + direction[2]! * t
        );
      else {
        hit.point = v(hits[i]!, hits[i + 1]!, hits[i + 2]!);
        i += 3;
      }
      hit.normal = v(hits[i]!, hits[i + 1]!, hits[i + 2]!);
      i += 3;
    } else if (!bounded) {
      hit.inside = true;
      if (q.type === "point") hit.point = { ...q.point };
    }
    results.push(hit);
  }
  if (o.sort === "distance" || mode === "closest")
    results.sort((a, b) => a.distance! - b.distance!);
  if (mode === "closest" && results.length > 1) results.length = 1;
  return results;
}
