import type {
  PhysicsColliderState,
  PhysicsDimension,
  PhysicsRaycastQuery,
  PhysicsQueryResult
} from "@gamekits/physics-core";
import { bits, vec, type RapierWorldPort } from "./bridge";

/** Rapier supplies distances/normals and the group broad-phase filter. Semantic names,
 * application IDs, sensor policy and result order remain the GameKits query contract. */
export function queryRay(
  world: RapierWorldPort,
  dim: PhysicsDimension,
  q: PhysicsRaycastQuery,
  colliders: ReadonlyMap<number, PhysicsColliderState>,
  groupNames?: Readonly<Record<string, number>>
): PhysicsQueryResult[] {
  const o = q.options ?? {},
    f = o.filter ?? q.filter,
    mode = o.mode ?? "all",
    trigger = o.triggerInteraction ?? (q.includeSensors === false ? "exclude" : "include");
  const origin = vec(dim, q.origin),
    dir = vec(dim, q.direction),
    len = Math.hypot(...dir);
  if (!len) throw Error("physics.native: zero ray direction");
  const x = dir[0] / len,
    y = dir[1] / len,
    z = dir[2] / len,
    max = q.maxDistance ?? Infinity;
  const bytes = world.ray(...origin, x, y, z, max, q.solid ?? true, ...bits(f, groupNames)),
    hits = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4),
    results: PhysicsQueryResult[] = [];
  const limit = mode === "all" ? Math.max(0, o.maxResults ?? Infinity) : 1;
  for (let i = 0; i < hits.length; i += 5) {
    const c = colliders.get(hits[i]!)!;
    if (
      !c.enabled ||
      (c.sensor && trigger === "exclude") ||
      (!c.sensor && trigger === "only") ||
      o.ignoreColliders?.includes(c.id) ||
      (o.includeColliders && !o.includeColliders.includes(c.id)) ||
      (c.bodyId && o.ignoreBodies?.includes(c.bodyId)) ||
      (o.includeBodies && (!c.bodyId || !o.includeBodies.includes(c.bodyId)))
    )
      continue;
    if (
      (f?.collidesWith &&
        c.filter?.groups &&
        !c.filter.groups.some((k) => f.collidesWith!.includes(k))) ||
      (f?.groups &&
        c.filter?.collidesWith &&
        !f.groups.some((k) => c.filter!.collidesWith!.includes(k)))
    )
      continue;
    const distance = hits[i + 1]!;
    results.push({
      colliderId: c.id,
      ...(c.bodyId !== undefined ? { bodyId: c.bodyId } : {}),
      sensor: c.sensor,
      distance,
      point: {
        x: origin[0] + x * distance,
        y: origin[1] + y * distance,
        ...(dim === "3d" ? { z: origin[2] + z * distance } : {})
      },
      normal: { x: hits[i + 2]!, y: hits[i + 3]!, ...(dim === "3d" ? { z: hits[i + 4]! } : {}) },
      ...(Number.isFinite(max) ? { fraction: distance / max } : {})
    });
    if (mode === "all" && results.length >= limit) break;
  }
  if (mode !== "all" || o.sort === "distance") results.sort((a, b) => a.distance! - b.distance!);
  if (results.length > limit) results.length = limit;
  return results;
}
