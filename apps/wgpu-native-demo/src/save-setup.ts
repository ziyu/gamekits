import type { WgpuMaterialPreset, WgpuModelMode } from "@gamekits/driver-wgpu";
import {
  createSaveManager,
  type SaveContributor,
  type SaveManager,
  type SaveStore
} from "@gamekits/save";

export const DEMO_SAVE_SLOT_ID = "slot-1";
export const DEMO_SAVE_SECTION_ID = "demo.state";
export const DEMO_SAVE_FORMAT_VERSION = "1.0.0";

export type DemoSaveSnapshot = {
  entityCount: number;
  paused: boolean;
  modelMode: WgpuModelMode;
  materialPreset: WgpuMaterialPreset;
  animatorState: "idle" | "walk";
  audioBgmEnabled: boolean;
  audioMuted: boolean;
  audioVolume: number;
  camera: {
    position: { x: number; y: number; z: number };
    target: { x: number; y: number; z: number };
    zoom: number;
  };
};

export function createDemoSaveManager(options: {
  store: SaveStore;
  captureState: () => DemoSaveSnapshot;
  restoreState: (snapshot: DemoSaveSnapshot) => void;
  clock?: () => number;
}): SaveManager {
  const manager = createSaveManager({
    appId: "gamekits.wgpu-native-demo",
    gameId: "orbital-guardian",
    gameVersion: "0.3.0",
    formatVersion: DEMO_SAVE_FORMAT_VERSION,
    store: options.store,
    ...(options.clock === undefined ? {} : { clock: options.clock })
  });

  const contributor: SaveContributor<DemoSaveSnapshot> = {
    id: DEMO_SAVE_SECTION_ID,
    version: "1.0.0",
    required: true,
    capture() {
      return {
        id: DEMO_SAVE_SECTION_ID,
        version: "1.0.0",
        data: options.captureState()
      };
    },
    validate(section) {
      const data = section.data;
      const issues = [];
      if (!data || typeof data.entityCount !== "number" || data.entityCount < 1) {
        issues.push({
          code: "demo.invalid_entity_count",
          message: "Saved entityCount must be a positive number",
          severity: "error" as const,
          path: "entityCount"
        });
      }
      if (data?.animatorState !== "idle" && data?.animatorState !== "walk") {
        issues.push({
          code: "demo.invalid_animator_state",
          message: "Saved animatorState must be 'idle' or 'walk'",
          severity: "error" as const,
          path: "animatorState"
        });
      }
      return { issues };
    },
    restore(_ctx, section) {
      options.restoreState(section.data);
    }
  };

  manager.registerContributor(contributor);
  return manager;
}
