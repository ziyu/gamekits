import type { JSX } from "@gamekits/ui-kit";
import { SessionView } from "@gamekits/ui-kit/sessions";
import { openCombatLab, type SandboxShellController } from "@app/domain";
import { sandboxSceneCatalog, type SandboxSceneId } from "../scenes/catalog";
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
  mount(controller: SandboxShellController, revision: () => number): JSX.Element;
};
const mounts: Record<SandboxSceneId, SceneMount> = {
  "tiny-camp": {
    shellTools: true,
    mount: (controller, revision) => (
      <SessionView
        open={controller.openTinyCamp}
        render={(session) => (
          <TinyCampView
            session={session}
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
        )}
      />
    )
  },
  "character-controller-lab": {
    shellTools: true,
    mount: (controller, revision) => (
      <SessionView
        open={controller.openCharacterLab}
        render={(session) => (
          <CharacterControllerLabView
            session={session}
            uiRuntime={controller.uiRuntime}
            revision={revision}
          />
        )}
      />
    )
  },
  combat: {
    shellTools: false,
    mount: ({ platform, uiRuntime }) => (
      <CombatRangeView open={() => openCombatLab({ platform, uiRuntime })} uiRuntime={uiRuntime} />
    )
  },
  "audio-lab": {
    shellTools: false,
    mount: ({ uiRuntime }) => <AudioLabView uiRuntime={uiRuntime} />
  },
  "animator-lab": {
    shellTools: false,
    mount: ({ uiRuntime }) => <AnimatorLabView uiRuntime={uiRuntime} />
  },
  "ai-lab": {
    shellTools: false,
    mount: ({ uiRuntime }) => <AiLabView uiRuntime={uiRuntime} />
  },
  "navigation-lab": {
    shellTools: false,
    mount: ({ platform, uiRuntime }) => (
      <NavigationLabView platform={platform} uiRuntime={uiRuntime} />
    )
  },
  "multiplayer-projectile-lab": {
    shellTools: true,
    mount: ({ devtools, uiRuntime }) => (
      <ProjectileLabView devtools={devtools} uiRuntime={uiRuntime} />
    )
  }
};
export const scenes = sandboxSceneCatalog.map((meta) => ({ ...meta, ...mounts[meta.id] }));
