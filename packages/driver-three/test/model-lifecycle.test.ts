import { afterEach, expect, it, vi } from "vitest";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createThreeRenderer } from "../src";
import { createThreeRuntimeResources } from "../src/driver/runtime";
import { createHeadlessThreeRuntime } from "./headless-runtime";

afterEach(() => vi.restoreAllMocks());

it("releases every GLTF scene and closes shared images only once", async () => {
  const image = { close: vi.fn() };
  const texture = new THREE.Texture(image);
  const textureDispose = vi.spyOn(texture, "dispose");
  const scenes = [new THREE.Group(), new THREE.Group()];
  const disposals = scenes.flatMap((scene) => {
    const geometry = new THREE.PlaneGeometry();
    const material = new THREE.MeshBasicMaterial({ map: texture });
    scene.add(new THREE.Mesh(geometry, material));
    return [vi.spyOn(geometry, "dispose"), vi.spyOn(material, "dispose")];
  });
  vi.spyOn(GLTFLoader.prototype, "loadAsync").mockResolvedValue({
    scene: scenes[0]!,
    scenes,
    animations: []
  } as unknown as GLTF);
  const resources = createThreeRuntimeResources(THREE, {
    assetLoadTimeoutMs: 1000,
    dracoDecoderPath: ""
  });
  try {
    await resources.loadModel("model", "fixture.glb");
    resources.unload("model");
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledOnce();
    expect(textureDispose).toHaveBeenCalledOnce();
    expect(image.close).toHaveBeenCalledOnce();
    expect(resources.has("model")).toBe(false);
  } finally {
    resources.dispose();
  }
});

it("clones independent skeletons and poses while sharing asset geometry and retaining culling", async () => {
  const source = new THREE.Group();
  const rig = new THREE.Bone();
  rig.name = "Rig";
  const hand = new THREE.Bone();
  hand.name = "Hand";
  rig.add(hand);
  const geometry = new THREE.BoxGeometry();
  const vertexCount = geometry.attributes.position!.count;
  geometry.setAttribute(
    "skinIndex",
    new THREE.Uint16BufferAttribute(new Uint16Array(vertexCount * 4).fill(1), 4)
  );
  const weights = new Float32Array(vertexCount * 4);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) weights[vertex * 4] = 1;
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  const material = new THREE.MeshBasicMaterial();
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = "Body";
  source.add(rig, mesh);
  mesh.bind(new THREE.Skeleton([rig, hand]));
  const geometryDispose = vi.spyOn(geometry, "dispose");
  const sourceMaterialDispose = vi.spyOn(material, "dispose");
  const clip = new THREE.AnimationClip("wave", 1, [
    new THREE.NumberKeyframeTrack("Hand.position[x]", [0, 1], [0, 4])
  ]);
  vi.spyOn(GLTFLoader.prototype, "loadAsync").mockResolvedValue({
    scene: source,
    scenes: [source],
    animations: [clip]
  } as unknown as GLTF);
  const resources = createThreeRuntimeResources(THREE, {
    assetLoadTimeoutMs: 1000,
    dracoDecoderPath: ""
  });
  const host = createHeadlessThreeRuntime({
    resources,
    createModel: () => resources.createModelInstance("character")!
  });
  const renderer = createThreeRenderer({ runtime: host.runtime });
  try {
    await resources.loadModel("character", "character.glb");
    renderer.createObject({ id: "first", type: "model" });
    renderer.createObject({ id: "second", type: "model" });
    const native = renderer.native();
    const first = native.node("first", "Body") as THREE.SkinnedMesh;
    const second = native.node("second", "Body") as THREE.SkinnedMesh;
    expect(first.skeleton).not.toBe(mesh.skeleton);
    expect(first.skeleton).not.toBe(second.skeleton);
    expect(first.skeleton.bones[1]).toBe(native.node("first", "Rig/Hand"));
    expect(second.skeleton.bones[1]).toBe(native.node("second", "Rig/Hand"));
    expect(first.geometry).toBe(geometry);
    expect(first.material).not.toBe(material);
    expect(first.material).not.toBe(second.material);
    expect(first.frustumCulled).toBe(true);
    expect(native.object("first").animations).toEqual([clip]);

    renderer.command!("first", { type: "animation.sample", args: { clip: "wave", timeMs: 750 } });
    renderer.command!("second", { type: "animation.sample", args: { clip: "wave", timeMs: 250 } });
    expect(native.node("first", "Rig/Hand").position.x).toBeCloseTo(3);
    expect(native.node("second", "Rig/Hand").position.x).toBeCloseTo(1);
    expect(hand.position.x).toBe(0);

    first.skeleton.computeBoneTexture();
    second.skeleton.computeBoneTexture();
    const firstBoneTextureDispose = vi.spyOn(first.skeleton.boneTexture!, "dispose");
    const secondBoneTextureDispose = vi.spyOn(second.skeleton.boneTexture!, "dispose");
    const firstMaterialDispose = vi.spyOn(first.material as THREE.Material, "dispose");
    renderer.destroyObject("first");
    expect(firstBoneTextureDispose).toHaveBeenCalledOnce();
    expect(firstMaterialDispose).toHaveBeenCalledOnce();
    expect(secondBoneTextureDispose).not.toHaveBeenCalled();
    expect(geometryDispose).not.toHaveBeenCalled();
    expect(sourceMaterialDispose).not.toHaveBeenCalled();
    expect(native.node("second", "Rig/Hand").position.x).toBeCloseTo(1);
    renderer.destroy();
    expect(secondBoneTextureDispose).toHaveBeenCalledOnce();
    resources.unload("character");
    expect(geometryDispose).toHaveBeenCalledOnce();
    expect(sourceMaterialDispose).toHaveBeenCalledOnce();
  } finally {
    renderer.destroy();
    resources.dispose();
  }
});
