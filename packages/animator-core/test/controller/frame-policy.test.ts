import { expect, it } from "vitest";
import { createAnimatorRuntime } from "../../src";
import { createMemoryAnimationPlaybackAdapter } from "../../src/testing";
import { animatorController, createAnimatorTestRegistry } from "../fixtures/animator-fixture";

it.each([undefined, "changes"] as const)(
  "preserves change-driven writes with framePolicy %s",
  (framePolicy) => {
    const adapter = createMemoryAnimationPlaybackAdapter();
    adapter.framePolicy = framePolicy;
    const runtime = createAnimatorRuntime({ dataRegistry: createAnimatorTestRegistry(), adapter });
    try {
      runtime.bind(animatorController("hero"));
      runtime.update(16, 16);
      runtime.update(16, 32);
      runtime.update(16, 48);
      expect(adapter.snapshot().appliedFrames).toBe(1);
      expect(adapter.frame("hero")!.timestamp).toBe(16);
    } finally {
      runtime.dispose();
    }
  }
);

it("submits authoritative continuous progress without extra seeks or duplicate markers", () => {
  const adapter = createMemoryAnimationPlaybackAdapter();
  adapter.framePolicy = "continuous";
  const runtime = createAnimatorRuntime({ dataRegistry: createAnimatorTestRegistry(), adapter });
  try {
    runtime.bind(animatorController("hero"));
    runtime.setParameter("hero", "moving", true);
    runtime.update(0, 0);
    expect(adapter.frame("hero")!.layers[0]).toMatchObject({ timeMs: 0, seek: true });
    runtime.update(100, 100);
    expect(adapter.frame("hero")!.layers[0]).toMatchObject({ timeMs: 100, seek: false });
    runtime.update(100, 200);
    expect(adapter.frame("hero")!.layers[0]).toMatchObject({
      timeMs: 200,
      normalizedTime: 0.25,
      seek: false
    });
    expect(adapter.frame("hero")!.markers.map((marker) => marker.markerId)).toEqual(["foot-left"]);
    runtime.update(0, 200);
    expect(adapter.frame("hero")!.markers).toEqual([]);
    expect(runtime.snapshot().emittedMarkers).toBe(1);
    expect(adapter.snapshot().appliedFrames).toBe(4);
    runtime.reset("hero");
    runtime.update(0, 200);
    expect(adapter.frame("hero")).toMatchObject({ generation: 1 });
    expect(adapter.frame("hero")!.layers.every((layer) => layer.seek)).toBe(true);
    runtime.update(100, 300);
    expect(adapter.frame("hero")!.layers.every((layer) => !layer.seek)).toBe(true);
  } finally {
    runtime.dispose();
  }
});
