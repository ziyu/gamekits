import type { JSX } from "nsh";
import { WgpuSurface } from "@gamekits/nsh-profile/wgpu";
import {
  openCombatLab,
  SANDBOX_NSH_SCENES,
  type SandboxShellController,
  type SandboxNshSceneId
} from "sandbox-domain";
import type { LabLifecycle } from "./use-lab-session";
import { TinyCampView } from "../scenes/tiny-camp/TinyCampView";
import { CombatRangeView } from "../scenes/combat/CombatRangeView";
import { AudioLabView } from "../scenes/audio-lab/AudioLabView";
import { AnimatorLabView } from "../scenes/animator-lab/AnimatorLabView";
import { CharacterControllerLabView } from "../scenes/character-controller-lab/CharacterControllerLabView";
import { AiLabView } from "../scenes/ai-lab/AiLabView";
import { NavigationLabView } from "../scenes/navigation-lab/NavigationLabView";
import { ProjectileLabView } from "../scenes/multiplayer-projectile-lab/ProjectileLabView";

type SceneMount = {
  shellTools: boolean;
  mount(
    controller: SandboxShellController,
    revision: () => number,
    onLifecycle: LabLifecycle
  ): JSX.Element;
};
const mounts: Record<SandboxNshSceneId, SceneMount> = {
  "tiny-camp": {
    shellTools: true,
    mount: (controller, revision) => {
      // NSH may read component props repeatedly. Create the session once per keyed mount.
      const session = controller.openTinyCamp();
      return (
        <TinyCampView
          session={session}
          surface={WgpuSurface}
          uiRuntime={controller.uiRuntime}
          revision={revision}
          devtoolsSummary={() => {
            const snap = controller.devtools.snapshot();
            return {
              sources: snap.dataSources.length,
              panels: snap.panels.length,
              traces: snap.traces.length,
              diagnostics: snap.diagnostics.length,
              profiler: snap.profiler.length
            };
          }}
        />
      );
    }
  },
  "character-controller-lab": {
    shellTools: true,
    mount: (controller, revision) => {
      const session = controller.openCharacterLab();
      return (
        <CharacterControllerLabView
          session={session}
          surface={WgpuSurface}
          uiRuntime={controller.uiRuntime}
          revision={revision}
        />
      );
    }
  },
  combat: {
    shellTools: false,
    mount: ({ platform, uiRuntime }, _, onLifecycle) => (
      <CombatRangeView
        open={() => openCombatLab({ platform, uiRuntime })}
        uiRuntime={uiRuntime}
        onLifecycle={onLifecycle}
      />
    )
  },
  "audio-lab": {
    shellTools: false,
    mount: (controller, _, onLifecycle) => (
      <AudioLabView uiRuntime={controller.uiRuntime} onLifecycle={onLifecycle} />
    )
  },
  "animator-lab": {
    shellTools: false,
    mount: (controller, _, onLifecycle) => (
      <AnimatorLabView uiRuntime={controller.uiRuntime} onLifecycle={onLifecycle} />
    )
  },
  "ai-lab": {
    shellTools: false,
    mount: (controller, _, onLifecycle) => (
      <AiLabView uiRuntime={controller.uiRuntime} onLifecycle={onLifecycle} />
    )
  },
  "navigation-lab": {
    shellTools: false,
    mount: (controller, _, onLifecycle) => (
      <NavigationLabView
        platform={controller.platform}
        uiRuntime={controller.uiRuntime}
        onLifecycle={onLifecycle}
      />
    )
  },
  "multiplayer-projectile-lab": {
    shellTools: true,
    mount: (controller, _, onLifecycle) => (
      <ProjectileLabView
        devtools={controller.devtools}
        uiRuntime={controller.uiRuntime}
        onLifecycle={onLifecycle}
      />
    )
  }
};
export const scenes = SANDBOX_NSH_SCENES.map((meta) => ({ ...meta, ...mounts[meta.id] }));
