import type { PhysicsBackendAdapter } from "@gamekits/physics-core";
import { initRapier2dPhysicsBackend } from "@gamekits/physics-rapier2d";
import { initRapier3dPhysicsBackend } from "@gamekits/physics-rapier3d";
import { checkedWebCheckpoints } from "./web-checkpoints";
export interface SurveyPhysics {
  two: PhysicsBackendAdapter;
  three: PhysicsBackendAdapter;
  live?: () => number[];
  implementation: string;
}
export async function loadPhysics(groups?: Record<string, number>): Promise<SurveyPhysics> {
  const [two, three] = await Promise.all([
    initRapier2dPhysicsBackend(groups ? { groups } : {}),
    initRapier3dPhysicsBackend(groups ? { groups } : {})
  ]);
  return {
    two: checkedWebCheckpoints(two),
    three: checkedWebCheckpoints(three),
    implementation: "WebAssembly"
  };
}
