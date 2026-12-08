import {
  createAnimationClipDataType,
  createAnimatorBindingDataType,
  createAnimatorGraphDataType
} from "@gamekits/animator-core";
import { createAssetDataType } from "@gamekits/asset";
import { createDataRegistry, type DataPack, type DataRegistry } from "@gamekits/data";

export const GUARDIAN_ASSET_ID = "model.guardian-walker";
export const GUARDIAN_BINDING_ID = "binding.guardian";
export const HERO_WALKER_OBJECT_ID = "hero.guardian.leader";
export const WING_LEFT_OBJECT_ID = "hero.guardian.wing_left";
export const WING_RIGHT_OBJECT_ID = "hero.guardian.wing_right";

export const HERO_CONTROLLER_ID = "ctrl.guardian.leader";
export const WING_LEFT_CONTROLLER_ID = "ctrl.guardian.wing_left";
export const WING_RIGHT_CONTROLLER_ID = "ctrl.guardian.wing_right";

export const DEMO_ANIMATOR_PACK: DataPack = {
  id: "wgpu.demo.animator",
  version: "1.0.0",
  entries: [
    {
      type: "asset.definition",
      id: GUARDIAN_ASSET_ID,
      data: {
        id: GUARDIAN_ASSET_ID,
        type: "model",
        group: "scene-glb",
        source: { type: "resource", path: "guardian-walker.glb" }
      }
    },
    {
      type: "animation.clip",
      id: "clip.guardian.idle",
      data: {
        id: "clip.guardian.idle",
        asset: { type: "model", assetId: GUARDIAN_ASSET_ID },
        backendClip: "idle",
        durationMs: 2000,
        loop: true
      }
    },
    {
      type: "animation.clip",
      id: "clip.guardian.walk",
      data: {
        id: "clip.guardian.walk",
        asset: { type: "model", assetId: GUARDIAN_ASSET_ID },
        backendClip: "walk",
        durationMs: 1000,
        loop: true,
        markers: [
          { id: "footstep_left", timeMs: 250, tags: ["audio", "footstep"] },
          { id: "footstep_right", timeMs: 750, tags: ["audio", "footstep"] }
        ]
      }
    },
    {
      type: "animation.clip",
      id: "clip.guardian.salute",
      data: {
        id: "clip.guardian.salute",
        asset: { type: "model", assetId: GUARDIAN_ASSET_ID },
        backendClip: "salute",
        durationMs: 900,
        loop: false,
        markers: [{ id: "salute_peak", timeMs: 300, tags: ["audio", "action"] }]
      }
    },
    {
      type: "animator.graph",
      id: "graph.guardian",
      data: {
        id: "graph.guardian",
        parameters: [
          { id: "moving", type: "boolean", default: true },
          { id: "walkSpeed", type: "number", default: 1.0 }
        ],
        layers: [
          {
            id: "base",
            initialState: "walk",
            states: [
              { id: "idle", clip: "idle", loop: true },
              { id: "walk", clip: "walk", loop: true, speedParameter: "walkSpeed" }
            ],
            transitions: [
              {
                from: "idle",
                to: "walk",
                conditions: [{ parameter: "moving", operator: "truthy" }]
              },
              {
                from: "walk",
                to: "idle",
                conditions: [{ parameter: "moving", operator: "falsy" }]
              }
            ]
          }
        ],
        oneShots: [
          {
            id: "salute",
            layer: "base",
            clip: "salute",
            priority: 10,
            repeat: "restart",
            interrupt: "always"
          }
        ]
      }
    },
    {
      type: "animator.binding",
      id: GUARDIAN_BINDING_ID,
      data: {
        id: GUARDIAN_BINDING_ID,
        graph: { type: "animator.graph", id: "graph.guardian" },
        clips: {
          idle: { type: "animation.clip", id: "clip.guardian.idle" },
          walk: { type: "animation.clip", id: "clip.guardian.walk" },
          salute: { type: "animation.clip", id: "clip.guardian.salute" }
        },
        fallbackClip: "idle"
      }
    }
  ]
};

export function createDemoAnimatorDataRegistry(): DataRegistry {
  const registry = createDataRegistry();
  registry.registerType(createAssetDataType());
  registry.registerType(createAnimationClipDataType());
  registry.registerType(createAnimatorGraphDataType());
  registry.registerType(createAnimatorBindingDataType());
  const validation = registry.registerPack(DEMO_ANIMATOR_PACK);
  const errors = validation.diagnostics.filter((d) => d.severity === "error");
  if (errors.length > 0) {
    throw new Error(`Invalid demo animator data pack: ${JSON.stringify(errors)}`);
  }
  return registry;
}
