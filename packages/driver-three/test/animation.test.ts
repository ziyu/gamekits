import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnimationClip,
  AnimationMixer,
  Bone,
  BooleanKeyframeTrack,
  Group,
  NumberKeyframeTrack
} from "three";
import type { AnimatorBindingDefinition } from "@gamekits/animator-core";
import type {
  AnimationPlaybackFrame,
  AnimationPlaybackLayerFrame
} from "@gamekits/animator-core/playback";
import { createThreeRenderer } from "../src";
import { createHeadlessThreeRuntime } from "./headless-runtime";

afterEach(() => vi.restoreAllMocks());

const binding: AnimatorBindingDefinition = {
  id: "character",
  graph: { type: "animator.graph", id: "character.graph" },
  clips: {}
};

function model() {
  const root = new Group();
  const rig = new Group();
  rig.name = "Rig";
  const hand = new Bone();
  hand.name = "Hand";
  rig.add(hand);
  root.add(rig);
  root.animations = [
    new AnimationClip("Move", 2, [new NumberKeyframeTrack("Hand.position[x]", [0, 2], [0, 10])]),
    new AnimationClip("Far", 2, [new NumberKeyframeTrack("Hand.position[x]", [0, 2], [0, 20])]),
    new AnimationClip("Offset", 2, [
      new NumberKeyframeTrack("Hand.position[x]", [0, 2], [100, 104])
    ])
  ];
  return root;
}

function fixture() {
  const host = createHeadlessThreeRuntime({ createModel: model });
  const renderer = createThreeRenderer({ runtime: host.runtime });
  const objectId = renderer.createObject({ id: "hero", type: "model" });
  const native = renderer.native();
  const hand = native.node(objectId, "Rig/Hand");
  return { ...host, renderer, native, hand, objectId, adapter: renderer.animation };
}

function layer(overrides: Partial<AnimationPlaybackLayerFrame> = {}): AnimationPlaybackLayerFrame {
  return {
    layerId: "base",
    clipId: "move",
    backendClip: "Move",
    asset: { assetId: "hero", type: "model" },
    kind: "state",
    timeMs: 500,
    normalizedTime: 0.5,
    speed: 1,
    loop: false,
    weight: 1,
    mode: "replace",
    seek: false,
    ...overrides
  };
}

function frame(
  layers = [layer()],
  overrides: Partial<AnimationPlaybackFrame> = {}
): AnimationPlaybackFrame {
  return {
    controllerId: "actor",
    renderObjectId: "hero",
    generation: 0,
    timestamp: 500,
    layers,
    markers: [],
    reasons: [],
    ...overrides
  };
}

describe("Three native animation commands", () => {
  it("plays real clip tracks using host delta and samples exact poses without a private clock", () => {
    const { renderer, native, hand, render } = fixture();
    renderer.command!("hero", { type: "animation.play", args: { animationId: "Move", speed: 2 } });
    native.updateAnimations(250);
    expect(hand.position.x).toBeCloseTo(2.5);
    native.updateAnimations(1_000);
    expect(hand.position.x).toBeCloseTo(2.5); // 2.5 seconds loops to 0.5.

    renderer.command!("hero", { type: "animation.sample", args: { clip: "Move", timeMs: 1_500 } });
    expect(hand.position.x).toBeCloseTo(7.5);
    const renders = render.mock.calls.length;
    native.updateAnimations(10_000);
    expect(hand.position.x).toBeCloseTo(7.5);
    expect(render).toHaveBeenCalledTimes(renders);
    renderer.command!("hero", { type: "animation.sample", args: { clip: "Move", timeMs: 200 } });
    expect(hand.position.x).toBeCloseTo(1);
    renderer.command!("hero", { type: "animation.sample", args: { clip: "Move", timeMs: 20_000 } });
    expect(hand.position.x).toBeCloseTo(10);

    renderer.command!("hero", { type: "animation.stop" });
    expect(hand.position.x).toBe(0);
    expect(native.animationSnapshot()).toEqual({
      mixers: 0,
      actions: 0,
      playingActions: 0,
      boundControllers: 0
    });
    renderer.destroy();
  });

  it("clamps a non-looping play at its final pose and rejects invalid commands before mutation", () => {
    const { renderer, native, hand } = fixture();
    renderer.command!("hero", { type: "animation.play", args: { clip: "Move", loop: false } });
    native.updateAnimations(10_000);
    expect(hand.position.x).toBeCloseTo(10);
    expect(native.animationSnapshot().playingActions).toBe(0);
    expect(() =>
      renderer.command!("hero", { type: "animation.sample", args: { clip: "Absent", timeMs: 0 } })
    ).toThrow(/missing or ambiguous/);
    expect(() => native.updateAnimations(NaN)).toThrow(/deltaMs/);
    expect(() =>
      renderer.command!("hero", { type: "animation.sample", args: { clip: "Move", timeMs: -1 } })
    ).toThrow(/timeMs/);
    expect(hand.position.x).toBeCloseTo(10);
    expect(native.animationSnapshot().actions).toBe(1);
    native.object("hero").animations.push(new AnimationClip("invalid", Infinity, []));
    expect(() =>
      renderer.command!("hero", { type: "animation.sample", args: { clip: "invalid" } })
    ).toThrow(/clip.duration/);
    expect(hand.position.x).toBeCloseTo(10);
    renderer.destroy();
  });

  it("handles zero-duration poses and rejects host clock overflow before advancing any object", () => {
    const { renderer, native, hand } = fixture();
    native
      .object("hero")
      .animations.push(
        new AnimationClip("still", 0, [new NumberKeyframeTrack("Hand.position[x]", [0], [3])])
      );
    renderer.command!("hero", { type: "animation.play", args: { clip: "still" } });
    native.updateAnimations(16);
    expect(hand.position.x).toBe(3);
    renderer.command!("hero", { type: "animation.play", args: { clip: "Move" } });
    renderer.createObject({ id: "other", type: "model" });
    renderer.command!("other", { type: "animation.play", args: { clip: "Move", speed: 1e308 } });
    expect(() => native.updateAnimations(2000)).toThrow(/native clock range/);
    expect(hand.position.x).toBe(0);
    expect(native.node("other", "Rig/Hand").position.x).toBe(0);
    renderer.destroy();
  });
});

describe("Three AnimationPlaybackAdapter", () => {
  it("uses authoritative normalized progress, supports backward seeks, and rejects stale generations", () => {
    const { renderer, native, hand, adapter } = fixture();
    adapter.bind("actor", binding, "hero");
    adapter.apply("actor", frame([layer({ speed: 3, timeMs: 50, normalizedTime: 0.75 })]));
    expect(hand.position.x).toBeCloseTo(7.5);
    native.updateAnimations(1_000);
    expect(hand.position.x).toBeCloseTo(7.5);
    adapter.apply("actor", frame([layer({ normalizedTime: 0.25, seek: true })]));
    expect(hand.position.x).toBeCloseTo(2.5);
    expect(native.animationSnapshot()).toMatchObject({ mixers: 1, actions: 1, playingActions: 0 });
    adapter.reset!("actor", 1);
    expect(hand.position.x).toBe(0);
    adapter.apply("actor", frame());
    expect(hand.position.x).toBe(0);
    adapter.apply("actor", frame([layer()], { generation: 1 }));
    expect(hand.position.x).toBeCloseTo(5);
    adapter.unbind("actor");
    expect(hand.position.x).toBe(0);
    expect(adapter.snapshot()).toMatchObject({
      boundControllers: 0,
      retainedFrames: 0,
      appliedFrames: 3
    });
    renderer.destroy();
  });

  it("blends weighted layers, independently samples the same source clip, and applies additive deltas", () => {
    const { renderer, native, hand, adapter } = fixture();
    adapter.bind("actor", binding, "hero");
    adapter.apply(
      "actor",
      frame([
        layer({ weight: 0.25 }),
        layer({ layerId: "upper", backendClip: "Far", weight: 0.75 })
      ])
    );
    expect(hand.position.x).toBeCloseTo(8.75);
    adapter.apply(
      "actor",
      frame([
        layer({ normalizedTime: 0.25, weight: 0.5 }),
        layer({ layerId: "upper", normalizedTime: 0.75, weight: 0.5 })
      ])
    );
    expect(hand.position.x).toBeCloseTo(5);
    adapter.apply(
      "actor",
      frame([
        layer({ normalizedTime: 1 }),
        layer({ layerId: "upper", backendClip: "Offset", mode: "additive", weight: 0.5 })
      ])
    );
    expect(hand.position.x).toBeCloseTo(11);
    expect(native.object("hero").animations[2]!.tracks[0]!.values[0]).toBe(100);
    adapter.apply("actor", frame([layer({ weight: 0.25 })]));
    expect(hand.position.x).toBeCloseTo(1.25); // Remaining weight comes from the original pose.
    expect(native.animationSnapshot().actions).toBe(1);
    native
      .object("hero")
      .animations.push(
        new AnimationClip("visibility", 1, [
          new BooleanKeyframeTrack("Hand.visible", [0, 1], [true, false])
        ])
      );
    expect(() =>
      adapter.apply(
        "actor",
        frame([
          layer({ normalizedTime: 1 }),
          layer({ layerId: "visibility", backendClip: "visibility", mode: "additive" })
        ])
      )
    ).toThrow(/Additive layers require/);
    expect(hand.position.x).toBeCloseTo(1.25);
    adapter.apply("actor", frame([]));
    expect(hand.position.x).toBe(0);
    expect(native.animationSnapshot().mixers).toBe(0);
    renderer.destroy();
  });

  it("validates complete frames and batches before changing poses, and renders a batch only once", () => {
    const { renderer, native, hand, adapter, render } = fixture();
    renderer.createObject({ id: "other", type: "model" });
    adapter.bind("actor", binding, "hero");
    adapter.bind("other-actor", binding, "other");
    render.mockClear();
    adapter.applyBatch!([
      frame(),
      frame([layer({ normalizedTime: 0.25 })], {
        controllerId: "other-actor",
        renderObjectId: "other"
      })
    ]);
    expect(render).toHaveBeenCalledOnce();
    expect(hand.position.x).toBeCloseTo(5);
    expect(native.node("other", "Rig/Hand").position.x).toBeCloseTo(2.5);
    expect(() =>
      adapter.apply(
        "actor",
        frame([layer({ normalizedTime: 1 }), layer({ layerId: "bad", backendClip: "Missing" })])
      )
    ).toThrow(/missing or ambiguous/);
    expect(() =>
      adapter.applyBatch!([
        frame([layer({ normalizedTime: 1 })]),
        frame([layer({ weight: NaN })], { controllerId: "other-actor", renderObjectId: "other" })
      ])
    ).toThrow(/weight/);
    expect(hand.position.x).toBeCloseTo(5);
    expect(native.node("other", "Rig/Hand").position.x).toBeCloseTo(2.5);
    expect(render).toHaveBeenCalledOnce();
    renderer.destroy();
  });

  it("enforces one writer for overlapping roots and releases ownership on unbind", () => {
    const { renderer, hand, adapter } = fixture();
    adapter.bind("actor", binding, "hero");
    adapter.apply("actor", frame());
    expect(() =>
      renderer.command!("hero", { type: "animation.play", args: { clip: "Move" } })
    ).toThrow(/playback owner/);
    expect(() =>
      adapter.apply("actor", frame([layer(), layer({ layerId: "bone", target: "Rig/Hand" })]))
    ).toThrow(/contain one another/);
    expect(hand.position.x).toBeCloseTo(5);
    adapter.unbind("actor");
    renderer.command!("hero", { type: "animation.sample", args: { clip: "Move", timeMs: 400 } });
    expect(hand.position.x).toBeCloseTo(2);
    renderer.destroy();
  });

  it("reuses a bounded action set and uncaches mixers on object destruction and replacement", () => {
    const stop = vi.spyOn(AnimationMixer.prototype, "stopAllAction");
    const uncache = vi.spyOn(AnimationMixer.prototype, "uncacheRoot");
    const clipAction = vi.spyOn(AnimationMixer.prototype, "clipAction");
    const { renderer, native, adapter } = fixture();
    adapter.bind("actor", binding, "hero");
    for (let index = 0; index < 40; index += 1) {
      adapter.apply("actor", frame([layer({ backendClip: index % 2 ? "Far" : "Move" })]));
      expect(native.animationSnapshot().actions).toBe(1);
      expect(clipAction.mock.contexts[0]!.stats.actions.total).toBe(1);
      expect(clipAction.mock.contexts[0]!.stats.bindings.total).toBe(1);
      expect(clipAction.mock.lastCall![0]).not.toBe(
        native.object("hero").animations[index % 2 ? 1 : 0]
      );
      expect((clipAction.mock.lastCall![0] as AnimationClip).tracks).toBe(
        native.object("hero").animations[index % 2 ? 1 : 0]!.tracks
      );
    }
    renderer.destroyObject("hero");
    expect(stop).toHaveBeenCalledOnce();
    expect(uncache).toHaveBeenCalledOnce();
    expect(clipAction.mock.contexts[0]!.stats.actions.total).toBe(0);
    expect(clipAction.mock.contexts[0]!.stats.bindings.total).toBe(0);
    expect(native.animationSnapshot()).toEqual({
      mixers: 0,
      actions: 0,
      playingActions: 0,
      boundControllers: 0
    });
    renderer.createObject({ id: "hero", type: "model" });
    adapter.apply("actor", frame());
    expect(native.node("hero", "Rig/Hand").position.x).toBe(0);
    renderer.destroy();
  });
});
