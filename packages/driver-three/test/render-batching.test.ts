import { describe, expect, it } from "vitest";
import { createThreeRenderer } from "../src";
import { createHeadlessThreeRuntime } from "./headless-runtime";

describe("Three render scheduling", () => {
  it("preserves immediate rendering and coalesces nested synchronous mutations into one draw", () => {
    const { runtime, render } = createHeadlessThreeRuntime();
    const renderer = createThreeRenderer({ runtime });
    const native = renderer.native();
    renderer.createObject({ id: "first", type: "group" });
    native.applyObjectState("first", { transform: { position: { x: 1 } } });
    expect(render).toHaveBeenCalledTimes(2);
    render.mockClear();
    const value = native.batch(() => {
      for (let index = 0; index < 100; index += 1) {
        const id = renderer.createObject({ type: "group" });
        native.applyObjectState(id, { transform: { position: { x: index } } });
      }
      native.batch(() => native.applyObjectState("first", { transform: { position: { x: 5 } } }));
      native.flush();
      expect(render).not.toHaveBeenCalled();
      return "completed";
    });
    expect(value).toBe("completed");
    expect(render).toHaveBeenCalledOnce();
    expect(native.object("first").position.x).toBe(5);
    native.flush();
    expect(render).toHaveBeenCalledOnce();
    renderer.destroy();
  });

  it("flushes only pending work in manual mode and unwinds failed batches", () => {
    const { runtime, render } = createHeadlessThreeRuntime();
    const renderer = createThreeRenderer({ runtime, renderMode: "manual" });
    const native = renderer.native();
    native.batch(() => {
      renderer.createObject({ id: "a", type: "group" });
      native.applyObjectState("a", { transform: { position: { x: 4 } } });
    });
    expect(render).not.toHaveBeenCalled();
    native.flush();
    native.flush();
    expect(render).toHaveBeenCalledOnce();
    expect(() =>
      native.batch(() => {
        native.applyObjectState("a", { transform: { position: { x: 8 } } });
        throw new Error("host failure");
      })
    ).toThrow("host failure");
    expect(render).toHaveBeenCalledOnce();
    native.flush();
    expect(render).toHaveBeenCalledTimes(2);
    expect(native.object("a").position.x).toBe(8);
    renderer.destroy();
  });

  it("defers requests made by render callbacks and prevents recursive draws", () => {
    const { runtime, render } = createHeadlessThreeRuntime();
    const renderer = createThreeRenderer({ runtime });
    const native = renderer.native();
    renderer.createObject({ id: "a", type: "group" });
    render.mockClear();
    let depth = 0;
    let peak = 0;
    render.mockImplementation(() => {
      depth += 1;
      peak = Math.max(peak, depth);
      if (render.mock.calls.length === 1)
        native.applyObjectState("a", { transform: { position: { x: 2 } } });
      depth -= 1;
    });
    native.applyObjectState("a", { transform: { position: { x: 1 } } });
    expect(render).toHaveBeenCalledOnce();
    expect(peak).toBe(1);
    native.flush();
    expect(render).toHaveBeenCalledTimes(2);
    expect(peak).toBe(1);
    expect(native.object("a").position.x).toBe(2);
    renderer.destroy();
  });

  it("retains pending work and reports both failures if a callback and its flush fail", () => {
    const { runtime, render } = createHeadlessThreeRuntime();
    const renderer = createThreeRenderer({ runtime });
    const native = renderer.native();
    renderer.createObject({ id: "a", type: "group" });
    const mutationError = new Error("mutation failed");
    const renderError = new Error("render failed");
    render.mockImplementation(() => {
      throw renderError;
    });
    let received: unknown;
    try {
      native.batch(() => {
        native.applyObjectState("a", { transform: { position: { x: 4 } } });
        throw mutationError;
      });
    } catch (error) {
      received = error;
    }
    expect(received).toBeInstanceOf(AggregateError);
    expect((received as AggregateError).errors).toEqual([mutationError, renderError]);
    expect((received as AggregateError).cause).toBe(mutationError);
    render.mockReset();
    native.flush();
    expect(render).toHaveBeenCalledOnce();
    renderer.destroy();
  });
});
