import { loadPhysics2d } from "@gamekits/nsh-profile/physics2d";
import { loadPhysics3d } from "@gamekits/nsh-profile/physics3d";
import { initializeRecastNavigation } from "@gamekits/navigation-recast";
import type { SandboxNshSceneId } from "./scene-catalog";

// Prepare only the selected backend on pointer/focus intent. The adapter owns its initialization promise.
export function prepareScene(id: SandboxNshSceneId) {
  const ready =
    id === "combat" || id === "multiplayer-projectile-lab"
      ? loadPhysics2d()
      : id === "character-controller-lab"
        ? loadPhysics3d()
        : id === "navigation-lab"
          ? initializeRecastNavigation()
          : undefined;
  void ready?.catch((reason: unknown) => console.warn("Scene preparation failed", id, reason));
}
