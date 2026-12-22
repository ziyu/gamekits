import type { PhysicsDimension, PhysicsShapeDefinition } from "@gamekits/physics-core";
import { finite, vec } from "./bridge";

/** Compact primitive payloads are shared between topology and spatial queries. */
export function shapeWords(dim: PhysicsDimension, s: PhysicsShapeDefinition): number[] {
  if ((s.type === "circle" && dim === "2d") || (s.type === "sphere" && dim === "3d"))
    return [0, finite(s.radius), 0, 0];
  if (s.type === "box" && (dim === "2d" ? (s.depth ?? 0) === 0 : s.depth !== undefined))
    return [1, finite(s.width), finite(s.height), finite(s.depth ?? 0)];
  if (s.type === "capsule") return [2, finite(s.radius), finite(s.height), 0];
  if (s.type === "polygon" || s.type === "polyline") {
    const min = s.type === "polyline" ? 2 : dim === "2d" ? 3 : 4;
    if (s.points.length < min || s.points.length > 0xffffff)
      throw Error("physics.native: invalid point count");
    const words = [s.type === "polygon" ? 3 : 4, s.points.length];
    for (const p of s.points) words.push(...vec(dim, p));
    return words;
  }
  throw Error(`physics.native: unsupported ${dim} shape ${s.type}`);
}
export function axesMask(dim: PhysicsDimension, names?: string[]): number {
  let mask = 0;
  for (const item of names ?? []) {
    const axis = item.toLowerCase();
    if (axis === "translation" || axis === "translations") mask |= 7;
    else if (axis === "rotation" || axis === "rotations" || axis === "angular") mask |= 56;
    else if (axis === "x") mask |= 1;
    else if (axis === "y") mask |= 2;
    else if (axis === "z") mask |= dim === "2d" ? 56 : 4;
    else if (dim === "3d") {
      if (["rx", "angular-x", "rotation-x"].includes(axis)) mask |= 8;
      if (["ry", "angular-y", "rotation-y"].includes(axis)) mask |= 16;
      if (["rz", "angular-z", "rotation-z"].includes(axis)) mask |= 32;
    }
  }
  return mask;
}
