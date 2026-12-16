import type { AppHost } from "@gamekits/app-host";
import { createKootaWorld, type KootaGameWorld } from "@gamekits/world-koota";

/** The session lends its world to GameRuntime until AppHost has disposed all modules. */
export function createWorldSession<T extends { host: AppHost }>(
  create: (world: KootaGameWorld) => T
) {
  const world = createKootaWorld();
  try {
    return Object.assign(create(world), { release: world.dispose });
  } catch (error) {
    world.dispose();
    throw error;
  }
}
