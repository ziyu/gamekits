import { expect, it, vi } from "vitest";
import { Group, Mesh, BoxGeometry, MeshBasicMaterial } from "three";
import { createThreeRenderer } from "../src";
import { createHeadlessThreeRuntime } from "./headless-runtime";

it("indexes imported hierarchy under explicit model paths without ambiguous name aliases", () => {
  const host = createHeadlessThreeRuntime({
    createModel() {
      const model = new Group();
      const rig = new Group();
      rig.name = "Rig";
      const hand = new Group();
      hand.name = "Hand";
      rig.add(hand);
      const slash = new Group();
      slash.name = "slash/name~part";
      const duplicateA = new Group();
      const duplicateB = new Group();
      duplicateA.name = duplicateB.name = "Socket";
      model.add(rig, slash, duplicateA, duplicateB, new Group());
      return model;
    }
  });
  const renderer = createThreeRenderer({ runtime: host.runtime });
  renderer.createObject({ id: "actor", type: "group", children: [{ id: "body", type: "model" }] });
  const native = renderer.native();
  expect(native.nodePaths("actor")).toEqual([
    "body",
    "body/Rig",
    "body/Rig/Hand",
    "body/slash~1name~0part",
    "body/Socket~32",
    "body/Socket~33",
    "body/~24"
  ]);
  expect(native.node("actor", ["body", "Rig", "Hand"]).name).toBe("Hand");
  expect(native.node("actor", "body/slash~1name~0part").name).toBe("slash/name~part");
  expect(native.node("actor", "body/Socket~32")).not.toBe(native.node("actor", "body/Socket~33"));
  expect(() => native.node("actor", "body/Socket")).toThrow(/Missing render node/);
  native.nodePaths("actor").length = 0;
  expect(native.nodePaths("actor")).toHaveLength(7);
  renderer.destroy();
});

it("rejects conflicting node paths without leaking a partially constructed scene object", () => {
  const geometry = new BoxGeometry();
  const material = new MeshBasicMaterial();
  const geometryDispose = vi.spyOn(geometry, "dispose");
  const materialDispose = vi.spyOn(material, "dispose");
  const host = createHeadlessThreeRuntime({
    createModel() {
      const root = new Group();
      const body = new Mesh(geometry, material);
      body.name = "body";
      root.add(body);
      return root;
    }
  });
  const renderer = createThreeRenderer({ runtime: host.runtime });
  expect(() =>
    renderer.createObject({
      id: "invalid",
      type: "model",
      children: [{ id: "body", type: "group" }]
    })
  ).toThrow(/Duplicate render node/);
  expect(host.scene.children).toHaveLength(0);
  expect(geometryDispose).toHaveBeenCalledOnce();
  expect(materialDispose).toHaveBeenCalledOnce();
  expect(() => renderer.getObjectHandle!("invalid")).toThrow(/Missing render object/);
  renderer.destroy();
});
