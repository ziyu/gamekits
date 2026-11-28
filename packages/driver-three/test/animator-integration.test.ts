import { expect, it } from "vitest";
import { AnimationClip, Group, NumberKeyframeTrack } from "three";
import { createAssetDataType } from "@gamekits/asset";
import { createDataRegistry } from "@gamekits/data";
import { createAnimatorDataTypes, createAnimatorRuntime } from "@gamekits/animator-core";
import { runAnimatorRuntimeConformance } from "@gamekits/animator-core/testing";
import { createThreeRenderer } from "../src";
import { createHeadlessThreeRuntime } from "./headless-runtime";

function createHarness() {
  const host = createHeadlessThreeRuntime({
    createModel() {
      const model = new Group();
      model.animations = [
        new AnimationClip("idle", 1, [new NumberKeyframeTrack(".position[x]", [0, 1], [0, 4])]),
        new AnimationClip("run", 1, [new NumberKeyframeTrack(".position[x]", [0, 1], [0, 20])]),
        new AnimationClip("fire", 1, [new NumberKeyframeTrack(".position[x]", [0, 1], [100, 104])])
      ];
      return model;
    }
  });
  const renderer = createThreeRenderer({ runtime: host.runtime });
  renderer.createObject({ id: "actor", type: "model" });
  const dataRegistry = createDataRegistry();
  dataRegistry.registerType(createAssetDataType());
  for (const type of createAnimatorDataTypes()) dataRegistry.registerType(type);
  const validation = dataRegistry.registerPack({
    id: "three.animator.test",
    version: "1.0.0",
    entries: [
      {
        type: "asset.definition",
        id: "character",
        data: { id: "character", type: "model", source: { type: "url", url: "/character.glb" } }
      },
      ...["idle", "run", "fire"].map((clip) => ({
        type: "animation.clip",
        id: `clip.${clip}`,
        data: {
          id: `clip.${clip}`,
          asset: { assetId: "character", type: "model" },
          backendClip: clip,
          durationMs: 1000
        }
      })),
      {
        type: "animator.graph",
        id: "graph",
        data: {
          id: "graph",
          parameters: [
            { id: "moving", type: "boolean", default: false },
            { id: "speed", type: "number", default: 1 }
          ],
          layers: [
            {
              id: "base",
              initialState: "idle",
              states: [
                { id: "idle", clip: "idle", loop: true },
                { id: "run", clip: "run", loop: true, speedParameter: "speed" }
              ],
              transitions: [
                {
                  from: "idle",
                  to: "run",
                  conditions: [{ parameter: "moving", operator: "truthy" }]
                }
              ]
            }
          ],
          oneShots: [{ id: "fire", layer: "base", clip: "fire" }]
        }
      },
      {
        type: "animator.binding",
        id: "binding",
        data: {
          id: "binding",
          graph: { type: "animator.graph", id: "graph" },
          clips: Object.fromEntries(
            ["idle", "run", "fire"].map((id) => [id, { type: "animation.clip", id: `clip.${id}` }])
          )
        }
      }
    ]
  });
  expect(validation.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual(
    []
  );
  const adapter = renderer.animation;
  const runtime = createAnimatorRuntime({ dataRegistry, adapter });
  return {
    runtime,
    adapter,
    renderer,
    native: renderer.native(),
    binding: { controllerId: "actor", bindingId: "binding", renderObjectId: "actor" },
    transitionParameter: "moving",
    oneShotId: "fire",
    dispose() {
      runtime.dispose();
      renderer.destroy();
    }
  };
}

it("satisfies animator runtime conformance with real Three playback", () => {
  const report = runAnimatorRuntimeConformance(createHarness);
  expect(report.checks).toHaveLength(5);
  expect(report.appliedFrames).toBe(3);
  expect(report.generation).toBe(1);
});

it("projects core state transitions and continuous speed changes into actual poses", () => {
  const harness = createHarness();
  try {
    harness.runtime.bind(harness.binding);
    harness.runtime.update(500, 500);
    expect(harness.native.object("actor").position.x).toBeCloseTo(2);
    harness.runtime.setParameter("actor", "moving", true);
    harness.runtime.update(250, 750);
    expect(harness.native.object("actor").position.x).toBeCloseTo(0);
    harness.runtime.update(250, 1000);
    expect(harness.native.object("actor").position.x).toBeCloseTo(5);
    harness.runtime.setParameter("actor", "speed", 2);
    harness.runtime.update(125, 1125);
    expect(harness.native.object("actor").position.x).toBeCloseTo(10);
    harness.native.updateAnimations(1000);
    expect(harness.native.object("actor").position.x).toBeCloseTo(10);
  } finally {
    harness.dispose();
  }
});
