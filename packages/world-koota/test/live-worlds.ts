import { universe } from "koota";

/** Read the allocator's actual retained worlds in the host test bundle. */
export function liveWorlds() {
  return universe.worlds.filter(Boolean).length;
}
