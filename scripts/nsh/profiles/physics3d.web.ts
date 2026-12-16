import type { Physics3d } from "./physics-types";
import { checkedWebCheckpoints } from "./web-checkpoints";

export async function loadPhysics3d(groups?: Record<string, number>): Promise<Physics3d> {
  const { initRapier3dPhysicsBackend } = await import("@gamekits/physics-rapier3d");
  const backend = await initRapier3dPhysicsBackend(groups ? { groups } : {});
  return { three: checkedWebCheckpoints(backend), implementation: "WebAssembly" };
}
