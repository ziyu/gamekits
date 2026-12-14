import type { Physics2d } from "./physics-types";
import { checkedWebCheckpoints } from "./web-checkpoints";

export async function loadPhysics2d(groups?: Record<string, number>): Promise<Physics2d> {
  const { initRapier2dPhysicsBackend } = await import("@gamekits/physics-rapier2d");
  const backend = await initRapier2dPhysicsBackend(groups ? { groups } : {});
  return { two: checkedWebCheckpoints(backend), implementation: "WebAssembly" };
}
