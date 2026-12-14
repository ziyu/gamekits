import { RapierScene } from "gamekits-nsh";
import { createNativeRapierBackend } from "../../../packages/physics-rapier-native/src";
import type { SurveyPhysics } from "./physics.web";
export type { SurveyPhysics } from "./physics.web";
export async function loadPhysics(groups?: Record<string, number>): Promise<SurveyPhysics> {
  return {
    two: createNativeRapierBackend("2d", RapierScene, groups),
    three: createNativeRapierBackend("3d", RapierScene, groups),
    implementation: "Rust",
    live: () => RapierScene.counts()
  };
}
