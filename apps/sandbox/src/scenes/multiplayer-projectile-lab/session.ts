import { createAppHost } from "@gamekits/app-host";
import type { DevToolsRuntime } from "@gamekits/devtools";
import { loadPhysics2d } from "@gamekits/nsh-profile/physics2d";
import { createMultiplayerProjectileLabRuntime } from "./runtime";

export async function openProjectileLab(devtools?: DevToolsRuntime) {
  const { two: physicsBackend } = await loadPhysics2d();
  const scene = await createMultiplayerProjectileLabRuntime({ physicsBackend, latencyMs: 240 });
  let unregister: (() => void) | undefined;
  const id = "sandbox.projectile-field";
  const host = createAppHost({
    id,
    services: [
      {
        key: { id },
        service: scene,
        lifecycle: {
          id,
          boot() {
            unregister = devtools?.registerDataSource({
              id: "sandbox.projectile-field.multiplayer",
              label: "Projectile Field Authority",
              kind: "multiplayer",
              snapshot: scene.multiplayerSnapshot
            });
          },
          tick: (_, frame) => scene.update(frame.delta),
          async dispose() {
            try {
              unregister?.();
            } finally {
              await scene.dispose();
            }
          }
        }
      }
    ]
  });
  return { host, scene };
}
