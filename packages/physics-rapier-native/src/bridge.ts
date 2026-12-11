import type {
  PhysicsDimension,
  PhysicsRotation,
  PhysicsVector,
  PhysicsCollisionFilter
} from "@gamekits/physics-core";

/** One synchronous VM boundary. No NSH types in the adapter or the domain. */
export interface RapierWorldPort {
  advance(commands: Uint8Array, ms?: number | null): Uint8Array;
  ray(
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    max: number,
    solid: boolean,
    category: number,
    mask: number
  ): Uint8Array;
  capture(): Uint8Array;
  restore(bytes: Uint8Array): void;
  dispose(): void;
}
export interface RapierWorldFactory {
  new (dim: number, x: number, y: number, z: number): RapierWorldPort;
  counts(): number[];
}
export type BridgeTiming = {
  /** Cumulative scene-bridge invocations, excluding construction and destruction. */
  calls: number;
  commandBytes: number;
  resultBytes: number;
  solverMs: number;
  callMs: number;
};
export function finite(x: number) {
  if (!Number.isFinite(Math.fround(x))) throw Error("physics.native: non-finite f32");
  return x;
}
export function vec(d: PhysicsDimension, v?: PhysicsVector): [number, number, number] {
  if (d === "2d" && v?.z !== undefined && v.z !== 0) throw Error("physics.native: z in 2D");
  return [finite(v?.x ?? 0), finite(v?.y ?? 0), finite(v?.z ?? 0)];
}
export function rot(d: PhysicsDimension, r?: PhysicsRotation): [number, number, number, number] {
  if (r === undefined) return [0, 0, 0, 1];
  if (d === "2d") {
    if (typeof r === "number") return [0, 0, finite(r), 1];
    if ("w" in r || r.x || r.y) throw Error("physics.native: expected planar rotation");
    return [0, 0, finite(r.z ?? 0), 1];
  }
  if (typeof r === "number") r = { x: 0, y: 0, z: r };
  if ("w" in r) return [finite(r.x), finite(r.y), finite(r.z), finite(r.w)];
  const [x, y, z] = vec(d, r).map((v) => v / 2),
    sx = Math.sin(x!),
    cx = Math.cos(x!),
    sy = Math.sin(y!),
    cy = Math.cos(y!),
    sz = Math.sin(z!),
    cz = Math.cos(z!);
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz
  ];
}
export function spin(d: PhysicsDimension, r?: PhysicsRotation): [number, number, number] {
  if (r === undefined) return [0, 0, 0];
  if (d === "2d") return [0, 0, rot(d, r)[2]];
  if (typeof r === "number" || "w" in r)
    throw Error("physics.native: expected angular velocity vector");
  return vec(d, r);
}
export function bits(
  f?: PhysicsCollisionFilter,
  names?: Readonly<Record<string, number>>
): [number, number] {
  const mask = (b: number | undefined, keys?: string[]) => {
    if (b === undefined && keys?.length) {
      b = 0;
      for (const k of keys) {
        const g = names?.[k];
        if (g === undefined) throw Error(`physics.native: unknown group ${k}`);
        b |= g;
      }
    }
    return (b ?? 65535) & 65535;
  };
  return [mask(f?.categoryBits, f?.groups), mask(f?.maskBits, f?.collidesWith)];
}
// A view of a reusable queue, not one outbound allocation or host invocation per body.
export class Commands {
  private words = new Float32Array(128);
  size = 0;
  private reserve(additional: number) {
    const end = this.size + additional;
    if (end > this.words.length) {
      const next = new Float32Array(Math.max(this.words.length * 2, end));
      next.set(this.words);
      this.words = next;
    }
    const offset = this.size;
    this.size = end;
    return offset;
  }
  put(...row: number[]) {
    const offset = this.reserve(row.length);
    this.words.set(row, offset);
  }
  velocity(slot: number, v: PhysicsVector, dim: PhysicsDimension) {
    const x = finite(v.x),
      y = finite(v.y),
      z = finite(v.z ?? 0);
    if (dim === "2d" && z !== 0) throw Error("physics.native: z in 2D");
    const i = this.reserve(5);
    this.words[i] = 7;
    this.words[i + 1] = slot;
    this.words[i + 2] = x;
    this.words[i + 3] = y;
    this.words[i + 4] = z;
  }
  release() {
    this.size = 0;
    this.words = new Float32Array();
  }
  take() {
    const bytes = new Uint8Array(this.words.buffer, 0, this.size * 4);
    this.size = 0;
    return bytes;
  }
}
export function clone<T>(x: T): T {
  if (Array.isArray(x)) return x.map(clone) as T;
  if (x && typeof x === "object") {
    const plain = Object.getPrototypeOf(x);
    if (plain !== Object.prototype && plain !== null)
      throw Error("physics.native: user data must be plain");
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, clone(v)])) as T;
  }
  return x;
}
