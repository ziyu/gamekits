import { vi } from "vitest";
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  PointLight,
  Scene
} from "three";
import type { ThreeDriverRuntime, ThreeRuntimeResources } from "../src";

/** Real scene objects and animation bindings, with only the WebGL render boundary replaced. */
export function createHeadlessThreeRuntime(
  options: {
    createGroup?: () => Object3D;
    createModel?: () => Object3D;
    resources?: ThreeRuntimeResources;
  } = {}
) {
  const render = vi.fn();
  const scene = new Scene();
  const resources: ThreeRuntimeResources = options.resources ?? {
    has: () => false,
    getTexture: () => undefined,
    createModelInstance: () => undefined,
    clipNames: () => [],
    summaries: () => [],
    loadTexture: async (id, url) => ({ id, url, kind: "texture", loadedAt: 0 }),
    loadModel: async (id, url) => ({ id, url, kind: "model", loadedAt: 0 }),
    unload() {},
    dispose() {}
  };
  const runtime: ThreeDriverRuntime = {
    view: { remove() {} } as unknown as HTMLCanvasElement,
    scene,
    camera: new PerspectiveCamera(60, 4 / 3, 0.1, 1000),
    setCamera(camera) {
      runtime.camera = camera;
    },
    resources,
    factories: {
      createGroup: options.createGroup ?? (() => new Group()),
      createMesh: () => new Mesh(new BoxGeometry(), new MeshBasicMaterial()),
      createLight: () => new PointLight(),
      createModel: options.createModel ?? (() => new Group())
    },
    resize() {},
    render,
    destroy() {
      resources.dispose();
    }
  };
  return { runtime, scene, render };
}
