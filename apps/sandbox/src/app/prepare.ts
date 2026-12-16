import { profile } from "@app/profile";
import type { SandboxSceneId } from "../scenes/catalog";

// Prepare only the selected backend on pointer/focus intent. The adapter owns its initialization promise.
export function prepareScene(id: SandboxSceneId) {
  const { loadPhysics2d, loadPhysics3d, initializeNavigation } = profile.adapters;
  const ready =
    id === "combat" || id === "multiplayer-projectile-lab"
      ? loadPhysics2d()
      : id === "character-controller-lab"
        ? loadPhysics3d()
        : id === "navigation-lab"
          ? initializeNavigation()
          : undefined;
  void ready?.catch((reason: unknown) => console.warn("Scene preparation failed", id, reason));
}
