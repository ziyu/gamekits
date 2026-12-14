export type SandboxNshSceneId =
  | "tiny-camp"
  | "combat"
  | "audio-lab"
  | "animator-lab"
  | "character-controller-lab"
  | "ai-lab"
  | "navigation-lab"
  | "multiplayer-projectile-lab";

export type SandboxSceneShellMeta = {
  readonly id: SandboxNshSceneId;
  readonly shortLabel: string;
  readonly title: string;
  readonly description: string;
  readonly capabilities: readonly string[];
  readonly defaultRenderMode: "2d" | "3d";
};

export const DEFAULT_SANDBOX_NSH_SCENE_ID: SandboxNshSceneId = "tiny-camp";

export const SANDBOX_NSH_SCENES: readonly SandboxSceneShellMeta[] = [
  {
    id: "tiny-camp",
    shortLabel: "TC",
    title: "Tiny Camp",
    description: "Cross-module camp simulation",
    capabilities: ["Data", "Asset", "TCA", "GAS", "Renderer"],
    defaultRenderMode: "2d"
  },
  {
    id: "combat",
    shortLabel: "CB",
    title: "Combat Range",
    description: "Physical delivery proving ground",
    capabilities: ["Combat", "Physics", "GAS", "World", "Data"],
    defaultRenderMode: "2d"
  },
  {
    id: "audio-lab",
    shortLabel: "AU",
    title: "Audio Lab",
    description: "Game audio domain verification console",
    capabilities: ["Music", "SFX", "Dialogue", "Mix", "Spatial"],
    defaultRenderMode: "2d"
  },
  {
    id: "animator-lab",
    shortLabel: "AN",
    title: "Animator Lab",
    description: "Semantic state, one-shot, marker, and phase playback bay",
    capabilities: ["Graph", "Layer", "One-shot", "Marker", "Phase Seek"],
    defaultRenderMode: "2d"
  },
  {
    id: "character-controller-lab",
    shortLabel: "CC",
    title: "Character Controller Lab",
    description: "Free-camera third-person locomotion and physics proving park",
    capabilities: [
      "Character Motor",
      "Third-person Camera",
      "Rapier3D",
      "Ground Probe",
      "Slope + Step",
      "Platform",
      "Coyote + Buffer",
      "Dive + Stagger"
    ],
    defaultRenderMode: "3d"
  },
  {
    id: "ai-lab",
    shortLabel: "AI",
    title: "AI Lab",
    description: "Utility decisions, interruption policy, memory, and budget pressure",
    capabilities: ["Utility", "Memory", "Task", "Intent", "Scheduler"],
    defaultRenderMode: "2d"
  },
  {
    id: "navigation-lab",
    shortLabel: "NV",
    title: "Navigation Lab",
    description: "Ashen Ford terrain, route choices, and replaceable backends",
    capabilities: ["Game Terrain", "Path", "Route Field", "Backend Provider", "Obstacles"],
    defaultRenderMode: "2d"
  },
  {
    id: "multiplayer-projectile-lab",
    shortLabel: "MP",
    title: "Projectile Combat Field",
    description: "Playable kinematic and rigid-body firefight across three network truths",
    capabilities: [
      "Multiplayer",
      "Multi-weapon Combat",
      "Prediction",
      "Physics Sweep",
      "Rigid Body",
      "Island Replay",
      "Authority",
      "Remote Playback"
    ],
    defaultRenderMode: "2d"
  }
];

export function resolveSandboxScene(search: string): SandboxSceneShellMeta {
  const requested = search ? new URLSearchParams(search).get("scene") : undefined;
  return (
    SANDBOX_NSH_SCENES.find(({ id }) => id === requested) ??
    requireSandboxNshScene(DEFAULT_SANDBOX_NSH_SCENE_ID)
  );
}

export function requireSandboxNshScene(id: SandboxNshSceneId): SandboxSceneShellMeta {
  const found = SANDBOX_NSH_SCENES.find((scene) => scene.id === id);
  if (!found) throw new Error(`Unknown sandbox scene: ${id}`);
  return found;
}
