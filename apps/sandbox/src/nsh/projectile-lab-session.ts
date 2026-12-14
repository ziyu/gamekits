import type { DevToolsRuntime } from "@gamekits/devtools";
import { loadPhysics2d } from "@gamekits/nsh-profile/physics2d";
import { createMultiplayerProjectileLabRuntime } from "../scenes/multiplayer-projectile-lab/runtime";

export async function openProjectileLab(devtools?: DevToolsRuntime) {
  const { two: physicsBackend } = await loadPhysics2d();
  const scene = await createMultiplayerProjectileLabRuntime({ physicsBackend, latencyMs: 240 });
  const unregister = devtools?.registerDataSource({
    id: "sandbox.projectile-field.multiplayer",
    label: "Projectile Field Authority",
    kind: "multiplayer",
    snapshot: scene.multiplayerSnapshot
  });
  return {
    scene,
    tick: scene.update,
    async dispose() {
      unregister?.();
      await scene.dispose();
    }
  };
}
