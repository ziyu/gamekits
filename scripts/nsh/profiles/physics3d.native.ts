import type { Physics3d } from "./physics-types";
import { RapierScene } from "gamekits-nsh";
import { createNativeRapierBackend } from "../../../packages/physics-rapier-native/src";

export async function loadPhysics3d(groups?: Record<string, number>): Promise<Physics3d> {
  return {
    three: createNativeRapierBackend("3d", RapierScene, groups),
    implementation: "Rust",
    live: () => RapierScene.counts()
  };
}
