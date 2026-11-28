import { afterEach, expect, it, vi } from "vitest";
import { AnimationClip, Group, Mesh, MeshBasicMaterial, NumberKeyframeTrack } from "three";
import { createThreeDriver, createThreeRenderer } from "../src";
import { createThreeDriverRuntime } from "../src/driver/runtime";
import { createHeadlessThreeRuntime } from "./headless-runtime";

vi.mock("../src/driver/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/driver/runtime")>();
  return { ...actual, createThreeDriverRuntime: vi.fn() };
});

afterEach(() => vi.restoreAllMocks());

function animatedHost() {
  return createHeadlessThreeRuntime({
    createModel() {
      const model = new Group();
      model.animations = [
        new AnimationClip("move", 1, [new NumberKeyframeTrack(".position[x]", [0, 1], [0, 10])])
      ];
      return model;
    }
  });
}

const bootContext = { container: {} as HTMLElement, width: 320, height: 240 };

it("isolates diagnostic observer failures and releases animation plus owned runtime", async () => {
  const host = animatedHost();
  vi.mocked(createThreeDriverRuntime).mockResolvedValue(host.runtime);
  const destroy = vi.spyOn(host.runtime, "destroy");
  const releaseResources = vi.spyOn(host.runtime.resources, "dispose");
  const driver = createThreeDriver();
  await driver.boot({
    ...bootContext,
    onDiagnostic() {
      throw new Error("observer failed");
    }
  });
  const renderer = driver.adapters().renderer;
  renderer.createObject({ id: "actor", type: "model" });
  renderer.command!("actor", { type: "animation.play", args: { clip: "move" } });
  const native = renderer.native();
  native.updateAnimations(500);
  expect(native.animationSnapshot().actions).toBe(1);
  expect(() => driver.dispose()).not.toThrow();
  expect(native.animationSnapshot()).toEqual({
    mixers: 0,
    actions: 0,
    playingActions: 0,
    boundControllers: 0
  });
  expect(host.scene.children).toHaveLength(0);
  expect(destroy).toHaveBeenCalledOnce();
  expect(releaseResources).toHaveBeenCalledOnce();
  expect(driver.snapshot().phase).toBe("disposed");
});

it("keeps the original render failure while finally disposing the owned runtime", async () => {
  const host = animatedHost();
  vi.mocked(createThreeDriverRuntime).mockResolvedValue(host.runtime);
  const destroy = vi.spyOn(host.runtime, "destroy");
  const releaseResources = vi.spyOn(host.runtime.resources, "dispose");
  const driver = createThreeDriver();
  await driver.boot(bootContext);
  const renderer = driver.adapters().renderer;
  renderer.createObject({ id: "actor", type: "model" });
  renderer.command!("actor", { type: "animation.play", args: { clip: "move" } });
  const native = renderer.native();
  const renderError = new Error("render failed during teardown");
  host.render.mockImplementation(() => {
    throw renderError;
  });
  let received: unknown;
  try {
    driver.dispose();
  } catch (error) {
    received = error;
  }
  expect(received).toBe(renderError);
  expect(destroy).toHaveBeenCalledOnce();
  expect(releaseResources).toHaveBeenCalledOnce();
  expect(native.animationSnapshot().mixers).toBe(0);
  expect(host.scene.children).toHaveLength(0);
  expect(driver.snapshot().phase).toBe("disposed");
  expect(() => driver.dispose()).not.toThrow();
  expect(destroy).toHaveBeenCalledOnce();
});

it("retains renderer and runtime errors while finalizing the driver phase", async () => {
  const host = animatedHost();
  vi.mocked(createThreeDriverRuntime).mockResolvedValue(host.runtime);
  const driver = createThreeDriver();
  await driver.boot(bootContext);
  const renderError = new Error("render failed");
  const nativeError = new Error("native disposal failed");
  host.render.mockImplementation(() => {
    throw renderError;
  });
  const destroy = vi.spyOn(host.runtime, "destroy").mockImplementation(() => {
    throw nativeError;
  });
  let received: unknown;
  try {
    driver.dispose();
  } catch (error) {
    received = error;
  }
  expect(received).toBeInstanceOf(AggregateError);
  expect((received as AggregateError).errors).toEqual([renderError, nativeError]);
  expect((received as AggregateError).cause).toBe(renderError);
  expect(destroy).toHaveBeenCalledOnce();
  expect(driver.snapshot().phase).toBe("disposed");
});

it("continues releasing other objects and clears the registry after an object cleanup error", () => {
  const host = createHeadlessThreeRuntime();
  const renderer = createThreeRenderer({ runtime: host.runtime });
  renderer.createObject({ id: "first", type: "mesh" });
  renderer.createObject({ id: "second", type: "mesh" });
  const native = renderer.native();
  const first = native.object("first") as Mesh;
  const second = native.object("second") as Mesh;
  const failure = new Error("material cleanup failed");
  vi.spyOn(first.material as MeshBasicMaterial, "dispose").mockImplementation(() => {
    throw failure;
  });
  const geometryDispose = vi.spyOn(second.geometry, "dispose");
  const materialDispose = vi.spyOn(second.material as MeshBasicMaterial, "dispose");
  let received: unknown;
  try {
    renderer.destroy();
  } catch (error) {
    received = error;
  }
  expect(received).toBe(failure);
  expect(geometryDispose).toHaveBeenCalledOnce();
  expect(materialDispose).toHaveBeenCalledOnce();
  expect(host.scene.children).toHaveLength(0);
  expect(() => renderer.getObjectHandle!("first")).toThrow(/Missing render object/);
  expect(() => renderer.getObjectHandle!("second")).toThrow(/Missing render object/);
});
