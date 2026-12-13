import { loadPhysics } from "@gamekits/nsh-profile/physics";
import { createMultiplayerProjectileLabRuntime } from "../scenes/multiplayer-projectile-lab/runtime";

export async function openProjectileLab() {
  const { two: physicsBackend } = await loadPhysics();
  const scene = await createMultiplayerProjectileLabRuntime({ physicsBackend, latencyMs: 240 });
  return { scene, tick: scene.update, dispose: scene.dispose };
}
