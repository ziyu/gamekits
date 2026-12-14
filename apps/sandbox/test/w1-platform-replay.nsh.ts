import { loadPhysics3d } from "@gamekits/nsh-profile/physics3d";
import { characterControllerLabIntent } from "../src/scenes/character-controller-lab/motor";
import { createCharacterControllerLab } from "../src/scenes/character-controller-lab/runtime";
import { replayW1PlatformRides } from "./w1-platform-replay";

export async function replayW1NshPlatformRides() {
  const { three } = await loadPhysics3d();
  const lab = createCharacterControllerLab(
    three as Parameters<typeof createCharacterControllerLab>[0]
  );
  try {
    return replayW1PlatformRides({
      prepare() {
        lab.reset();
        lab.moveToStation("platform");
      },
      step(axes) {
        lab.setIntent(characterControllerLabIntent(axes));
        return lab.singleStep();
      }
    });
  } finally {
    lab.dispose();
  }
}
