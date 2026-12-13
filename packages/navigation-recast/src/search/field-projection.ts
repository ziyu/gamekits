import type { NavigationPoint } from "@gamekits/navigation-core";

export type RecastFieldProjector = {
  project(
    points: readonly NavigationPoint[],
    includeFlags: number
  ): {
    ref(index: number): number;
    point(index: number): NavigationPoint;
  };
  dispose(): void;
};

// The default Recast entry uses the existing WASM query. The Linux NSH build
// replaces this private factory with the Detour batch projector.
export function createFieldProjector(
  _artifact: Uint8Array,
  _halfExtents: NavigationPoint
): RecastFieldProjector | undefined {
  return undefined;
}
