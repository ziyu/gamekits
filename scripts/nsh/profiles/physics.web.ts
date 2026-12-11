import type { PhysicsBackendAdapter } from "@gamekits/physics-core";
import { initRapier2dPhysicsBackend } from "@gamekits/physics-rapier2d";
import { initRapier3dPhysicsBackend } from "@gamekits/physics-rapier3d";
export interface SurveyPhysics {
  two: PhysicsBackendAdapter;
  three: PhysicsBackendAdapter;
  live?: () => number[];
  implementation: string;
}
export async function loadPhysics(): Promise<SurveyPhysics> {
  const [two, three] = await Promise.all([
    initRapier2dPhysicsBackend(),
    initRapier3dPhysicsBackend()
  ]);
  return { two, three, implementation: "WebAssembly" };
}
