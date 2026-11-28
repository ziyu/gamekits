import { afterEach, describe, expect, it } from "vitest";
import {
  AnimationClip,
  Bone,
  Box3,
  BoxGeometry,
  Float32BufferAttribute,
  Frustum,
  Group,
  Matrix4,
  MeshBasicMaterial,
  NumberKeyframeTrack,
  PerspectiveCamera,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3
} from "three";
import type { AnimationPlaybackFrame } from "@gamekits/animator-core/playback";
import { createThreeRenderer, type ThreeRendererAdapter } from "../src";
import { createHeadlessThreeRuntime } from "./headless-runtime";

const renderers: ThreeRendererAdapter[] = [];
afterEach(() => {
  for (const renderer of renderers) renderer.destroy();
  renderers.length = 0;
});

function createModel() {
  const model = new Group();
  const rig = new Group();
  rig.name = "Rig";
  const bone = new Bone();
  bone.name = "Hand";
  rig.add(bone);
  const geometry = new BoxGeometry(1, 1, 1);
  geometry.translate(8, 0, 0);
  const count = geometry.attributes.position!.count;
  geometry.setAttribute("skinIndex", new Uint16BufferAttribute(new Uint16Array(count * 4), 4));
  const weights = new Float32Array(count * 4);
  for (let index = 0; index < count; index += 1) weights[index * 4] = 1;
  geometry.setAttribute("skinWeight", new Float32BufferAttribute(weights, 4));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
  mesh.name = "Body";
  model.add(rig, mesh);
  mesh.bind(new Skeleton([bone]));

  const otherBone = new Bone();
  otherBone.name = "UnrelatedBone";
  const otherMesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
  otherMesh.name = "UnrelatedMesh";
  otherMesh.frustumCulled = false;
  model.add(otherBone, otherMesh);
  otherMesh.bind(new Skeleton([otherBone]));
  model.animations = [
    new AnimationClip("enter", 1, [new NumberKeyframeTrack("Hand.position[x]", [0, 1], [0, -8])])
  ];
  return model;
}

function fixture() {
  const host = createHeadlessThreeRuntime({ createModel });
  const renderer = createThreeRenderer({ runtime: host.runtime });
  renderers.push(renderer);
  renderer.createObject({ id: "actor", type: "model" });
  renderer.createObject({ id: "other-actor", type: "model" });
  const native = renderer.native();
  const mesh = native.node("actor", "Body") as SkinnedMesh;
  const unrelated = native.node("actor", "UnrelatedMesh") as SkinnedMesh;
  const other = native.node("other-actor", "Body") as SkinnedMesh;
  host.scene.updateMatrixWorld(true);
  const camera = new PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.z = 5;
  camera.updateMatrixWorld(true);
  const frustum = new Frustum().setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  );
  for (const object of [mesh, unrelated, other]) {
    object.computeBoundingBox();
    expect(frustum.intersectsObject(object)).toBe(false);
  }
  return { renderer, native, mesh, unrelated, other, frustum };
}

function assertEntered(mesh: SkinnedMesh, frustum: Frustum): void {
  expect(mesh.boundingSphere).toBeNull();
  expect(mesh.boundingBox).toBeNull();
  expect(mesh.frustumCulled).toBe(true);
  expect(frustum.intersectsObject(mesh)).toBe(true);
  expect(new Box3().setFromObject(mesh).getCenter(new Vector3()).x).toBeCloseTo(0);
}

function assertRestored(mesh: SkinnedMesh, frustum: Frustum): void {
  expect(mesh.boundingSphere).toBeNull();
  expect(mesh.boundingBox).toBeNull();
  expect(frustum.intersectsObject(mesh)).toBe(false);
  expect(new Box3().setFromObject(mesh).getCenter(new Vector3()).x).toBeCloseTo(8);
}

describe("animated SkinnedMesh bounds", () => {
  it.each([undefined, "Rig", "Rig/Hand"])(
    "invalidates instance bounds after sampling target %s",
    (target) => {
      const { renderer, mesh, unrelated, other, frustum } = fixture();
      const geometrySphere = mesh.geometry.boundingSphere;
      const geometryBox = mesh.geometry.boundingBox;
      const unrelatedSphere = unrelated.boundingSphere;
      const unrelatedBox = unrelated.boundingBox;
      const otherSphere = other.boundingSphere;
      const otherBox = other.boundingBox;
      renderer.command!("actor", {
        type: "animation.sample",
        ...(target === undefined ? {} : { target }),
        args: { clip: "enter", timeMs: 1000 }
      });
      assertEntered(mesh, frustum);
      expect(mesh.geometry.boundingSphere).toBe(geometrySphere);
      expect(mesh.geometry.boundingBox).toBe(geometryBox);
      expect(mesh.geometry.boundingBox!.getCenter(new Vector3()).x).toBe(8);
      expect(other.boundingSphere).toBe(otherSphere);
      expect(other.boundingBox).toBe(otherBox);
      expect(frustum.intersectsObject(other)).toBe(false);
      expect(unrelated.frustumCulled).toBe(false);
      if (target !== undefined) {
        expect(unrelated.boundingSphere).toBe(unrelatedSphere);
        expect(unrelated.boundingBox).toBe(unrelatedBox);
      }
    }
  );

  it("refreshes sibling mesh bounds on play, host advance and stop restoration", () => {
    const { renderer, native, mesh, frustum } = fixture();
    renderer.command!("actor", {
      type: "animation.play",
      target: "Rig/Hand",
      args: { clip: "enter", timeMs: 1000, loop: false }
    });
    assertEntered(mesh, frustum);
    renderer.command!("actor", { type: "animation.stop", target: "Rig/Hand" });
    assertRestored(mesh, frustum);
    renderer.command!("actor", {
      type: "animation.play",
      target: "Rig",
      args: { clip: "enter", loop: false }
    });
    expect(frustum.intersectsObject(mesh)).toBe(false);
    mesh.computeBoundingBox();
    native.updateAnimations(1000);
    assertEntered(mesh, frustum);
    renderer.command!("actor", { type: "animation.stop", target: "Rig" });
    assertRestored(mesh, frustum);
  });

  it.each(["reset", "unbind", "empty-frame", "dispose"] as const)(
    "invalidates bounds when %s restores the controller pose",
    (operation) => {
      const { renderer, mesh, frustum } = fixture();
      const adapter = renderer.animation;
      adapter.bind(
        "controller",
        {
          id: "binding",
          graph: { type: "animator.graph", id: "graph" },
          clips: {},
          target: "Rig/Hand"
        },
        "actor"
      );
      const frame: AnimationPlaybackFrame = {
        controllerId: "controller",
        renderObjectId: "actor",
        generation: 0,
        timestamp: 1000,
        layers: [
          {
            layerId: "base",
            clipId: "enter",
            asset: { assetId: "actor", type: "model" },
            kind: "state",
            timeMs: 1000,
            normalizedTime: 1,
            speed: 1,
            loop: false,
            weight: 1,
            mode: "replace",
            seek: false
          }
        ],
        markers: [],
        reasons: []
      };
      adapter.apply("controller", frame);
      assertEntered(mesh, frustum);
      if (operation === "reset") adapter.reset!("controller", 1);
      else if (operation === "unbind") adapter.unbind("controller");
      else if (operation === "empty-frame") adapter.apply("controller", { ...frame, layers: [] });
      else adapter.dispose!();
      assertRestored(mesh, frustum);
    }
  );
});
