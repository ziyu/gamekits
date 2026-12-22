import type { PhysicsBackendAdapter } from "@gamekits/physics-core";
export type RapierProfile = { implementation: string; live?: () => number[] };
export type Physics2d = RapierProfile & { two: PhysicsBackendAdapter };
export type Physics3d = RapierProfile & { three: PhysicsBackendAdapter };
