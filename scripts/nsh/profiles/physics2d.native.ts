import type { Physics2d } from "./physics-types";
import { RapierScene } from "gamekits-nsh";
import { createNativeRapierBackend } from "../../../packages/physics-rapier-native/src";

export async function loadPhysics2d(groups?: Record<string, number>): Promise<Physics2d> {
  return {
    two: createNativeRapierBackend("2d", RapierScene, groups),
    implementation: "Rust",
    live: () => RapierScene.counts()
  };
}
