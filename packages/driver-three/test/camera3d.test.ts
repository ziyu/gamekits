import { describe, expect, it, vi } from "vitest";
import {
  createCameraController3D,
  type CameraProjection3D,
  type CameraState3D
} from "@gamekits/camera-core";
import {
  Group,
  OrthographicCamera,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  type Camera
} from "three";
import {
  createThreeDriver,
  createThreeDriverCameraAdapter3D,
  type ThreeDriverRuntime
} from "../src";

function fixture() {
  const scene = new Scene();
  const runtime: ThreeDriverRuntime = {
    view: {} as HTMLCanvasElement,
    scene,
    camera: new OrthographicCamera(),
    setCamera(camera: Camera) {
      runtime.camera.removeFromParent();
      scene.add(camera);
      runtime.camera = camera;
    },
    render: vi.fn(),
    resize: vi.fn(),
    destroy: vi.fn(),
    factories: {
      createGroup: () => new Group(),
      createMesh: () => new Group(),
      createLight: () => new Group(),
      createModel: () => new Group()
    },
    resources: {
      has: () => false,
      getTexture: () => undefined,
      createModelInstance: () => undefined,
      clipNames: () => [],
      summaries: () => [],
      unload() {},
      dispose() {},
      async loadTexture(id, url) {
        return { id, url, kind: "texture", loadedAt: 0 };
      },
      async loadModel(id, url) {
        return { id, url, kind: "model", loadedAt: 0 };
      }
    }
  };
  scene.add(runtime.camera);
  return runtime;
}

function state(projection: CameraProjection3D, up = { x: 0, y: 1, z: 0 }): CameraState3D {
  return createCameraController3D({
    viewport: { width: 800, height: 600 },
    state: {
      position: { x: 8, y: 6, z: 10 },
      target: { x: 1, y: 2, z: -1 },
      up,
      projection,
      zoom: 1.4
    }
  }).getState();
}

describe("Three spatial camera bridge", () => {
  it.each<CameraProjection3D>([
    { kind: "perspective", fovDegrees: 60, near: 0.1, far: 500 },
    { kind: "orthographic", height: 20, near: 0.1, far: 500 }
  ])("matches Three projection and picking for $kind without a GPU", (projection) => {
    const runtime = fixture();
    const adapter = createThreeDriverCameraAdapter3D({ runtime: () => runtime });
    for (const up of [
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 }
    ]) {
      const cameraState = state(projection, up);
      adapter.applyCameraState(cameraState);
      for (const point of [cameraState.target, { x: -2, y: 1, z: 0 }, { x: 4, y: -3, z: -10 }]) {
        const native = new Vector3(point.x, point.y, point.z).project(runtime.camera);
        const core = adapter.worldToScreen(point)!;
        expect(core.x).toBeCloseTo((native.x + 1) * 400, 7);
        expect(core.y).toBeCloseTo((1 - native.y) * 300, 7);
        const raycaster = new Raycaster();
        raycaster.setFromCamera(new Vector2(native.x, native.y), runtime.camera);
        const ray = adapter.screenToRay(core);
        expect(ray.direction.x).toBeCloseTo(raycaster.ray.direction.x, 7);
        expect(ray.direction.y).toBeCloseTo(raycaster.ray.direction.y, 7);
        expect(ray.direction.z).toBeCloseTo(raycaster.ray.direction.z, 7);
        expect(ray.origin.x).toBeCloseTo(raycaster.ray.origin.x, 7);
        expect(ray.origin.y).toBeCloseTo(raycaster.ray.origin.y, 7);
        expect(ray.origin.z).toBeCloseTo(raycaster.ray.origin.z, 7);
      }
    }
  });

  it("keeps world coordinates when an injected native camera has a transformed parent", () => {
    const runtime = fixture();
    runtime.setCamera!(new PerspectiveCamera());
    const parent = new Group();
    parent.position.set(3, 4, 5);
    parent.rotation.set(0.2, -0.4, 0.1);
    runtime.scene.add(parent);
    parent.add(runtime.camera);
    // This runtime retains its own camera parent when the camera kind does not change.
    runtime.setCamera = (camera) => {
      runtime.camera = camera;
    };
    const adapter = createThreeDriverCameraAdapter3D({ runtime: () => runtime });
    const cameraState = state({ kind: "perspective", fovDegrees: 60, near: 0.1, far: 500 });
    adapter.applyCameraState(cameraState);
    const native = new Vector3(1, 2, -1).project(runtime.camera);
    expect(native.x).toBeCloseTo(0, 7);
    expect(native.y).toBeCloseTo(0, 7);
    expect(runtime.camera.getWorldPosition(new Vector3()).toArray()).toEqual([8, 6, 10]);
  });

  it("switches native projection with one camera and rejects unsupported injected replacements", () => {
    const runtime = fixture();
    const adapter = createThreeDriverCameraAdapter3D({ runtime: () => runtime });
    const perspective = state({ kind: "perspective", fovDegrees: 60, near: 0.1, far: 500 });
    expect(() => adapter.screenToRay({ x: 0, y: 0 })).toThrow(/Apply a 3D/);
    adapter.applyCameraState(perspective);
    expect((runtime.camera as PerspectiveCamera).isPerspectiveCamera).toBe(true);
    adapter.applyCameraState({
      ...perspective,
      projection: { kind: "orthographic", height: 25, near: 0.1, far: 500 }
    });
    expect(runtime.scene.children).toEqual([runtime.camera]);
    const before = adapter.getState();
    delete runtime.setCamera;
    expect(() => adapter.applyCameraState(perspective)).toThrow(/setCamera/);
    expect(adapter.getState()).toEqual(before);
    expect(() => adapter.applyCameraState({ ...before!, zoom: 0 })).toThrow();
    expect(adapter.getState()).toEqual(before);
  });

  it("rejects scaled camera parents before changing native or core camera state", () => {
    const runtime = fixture();
    const parent = new Group();
    runtime.scene.add(parent);
    parent.add(runtime.camera);
    const adapter = createThreeDriverCameraAdapter3D({ runtime: () => runtime });
    const initial = state({ kind: "orthographic", height: 20, near: 0.1, far: 500 });
    adapter.applyCameraState(initial);
    const nativePosition = runtime.camera.position.clone();
    parent.scale.setScalar(2);
    expect(() =>
      adapter.applyCameraState({ ...initial, position: { x: 20, y: 10, z: 15 } })
    ).toThrow(/without scale or shear/);
    expect(adapter.getState()).toEqual(initial);
    expect(runtime.camera.position).toEqual(nativePosition);
    expect(runtime.camera.parent).toBe(parent);
  });

  it("shares manual frame submission with object changes and keeps native camera handles current", async () => {
    const runtime = fixture();
    const driver = createThreeDriver({ runtime, renderer: { renderMode: "manual" } });
    await driver.boot({ width: 800, height: 600 });
    const { renderer, camera3D } = driver.adapters();
    const native = renderer.native();
    const objectId = renderer.createObject({ type: "container" });
    camera3D.applyCameraState(state({ kind: "perspective", fovDegrees: 60, near: 0.1, far: 500 }));
    native.applyObjectState(objectId, { position: { x: 1, y: 2, z: 3 } });
    expect(runtime.render).not.toHaveBeenCalled();
    expect(native.camera).toBe(runtime.camera);
    native.flush();
    expect(runtime.render).toHaveBeenCalledTimes(1);
    native.flush();
    expect(runtime.render).toHaveBeenCalledTimes(1);
    driver.dispose();
  });

  it("validates boot camera options before touching an injected runtime", async () => {
    const runtime = fixture();
    const driver = createThreeDriver({
      runtime,
      runtimeOptions: {
        camera: { ...state({ kind: "perspective", fovDegrees: 60, near: 0.1, far: 500 }), zoom: 0 }
      }
    });
    await expect(driver.boot({ width: 800, height: 600 })).rejects.toThrow();
    expect(runtime.resize).not.toHaveBeenCalled();
    expect(runtime.render).not.toHaveBeenCalled();
  });
});
