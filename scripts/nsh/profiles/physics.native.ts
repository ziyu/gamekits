import { RapierScene } from "gamekits-nsh";
import { createNativeRapierBackend } from "../../../packages/physics-rapier-native/src";
import type { SurveyPhysics } from "./physics.web";
export async function loadPhysics(): Promise<SurveyPhysics> {
  return {
    two: createNativeRapierBackend("2d", RapierScene),
    three: createNativeRapierBackend("3d", RapierScene),
    implementation: "Rust",
    live: () => RapierScene.counts()
  };
}
