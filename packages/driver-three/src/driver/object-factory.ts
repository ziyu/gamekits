import { GameError } from "@gamekits/core";
import type { RenderNodeDefinition, RenderObjectDefinition } from "@gamekits/renderer-core";
import type { Object3D } from "three";
import type { ThreeRenderRecord } from "./object-registry";
import { disposeObjectTree, type ThreeDriverRuntime } from "./runtime";
import type { ThreeObjectTarget } from "./structural-types";
import { applyObjectDefinition } from "./target-state";

export const SUPPORTED_OBJECT_TYPES = [
  "container",
  "group",
  "mesh",
  "model",
  "debug.square",
  "debug.cube",
  "light"
] as const;

export function createThreeRenderRecord(
  runtime: ThreeDriverRuntime,
  id: string,
  definition: RenderObjectDefinition
): ThreeRenderRecord {
  const native = createThreeObject(runtime, definition);
  const record: ThreeRenderRecord = {
    id,
    type: definition.type,
    native,
    nodes: new Map()
  };

  try {
    markObject(native, "renderObjectId", id);
    applyObjectDefinition(native, definition);
    if (definition.type === "model") indexModelNodes(record, native, []);
    for (const child of definition.children ?? []) {
      attachChildNode(runtime, native, record, child, []);
    }
    runtime.scene.add?.(native);
    return record;
  } catch (error) {
    runtime.scene.remove?.(native);
    disposeObjectTree(native as unknown as ThreeObjectTarget);
    throw error;
  }
}

function attachChildNode(
  runtime: ThreeDriverRuntime,
  parent: Object3D,
  record: ThreeRenderRecord,
  definition: RenderNodeDefinition,
  pathPrefix: string[]
): void {
  const nodeId = definition.id ?? `${definition.type}-${record.nodes.size}`;
  const nodePath = [...pathPrefix, nodeId].join("/");
  assertUniqueNode(record, nodePath);
  const native = createThreeObject(runtime, definition);
  parent.add?.(native);
  markObject(native, "renderNodePath", nodePath);
  applyObjectDefinition(native, definition);
  record.nodes.set(nodePath, native);
  if (definition.type === "model") indexModelNodes(record, native, [...pathPrefix, nodeId]);

  for (const child of definition.children ?? []) {
    attachChildNode(runtime, native, record, child, [...pathPrefix, nodeId]);
  }
}

function indexModelNodes(record: ThreeRenderRecord, parent: Object3D, path: string[]): void {
  const children = parent.children ?? [];
  const nameCounts = new Map<string, number>();
  for (const child of children) {
    if (child.name) nameCounts.set(child.name, (nameCounts.get(child.name) ?? 0) + 1);
  }
  children.forEach((child, index) => {
    // Escape separators and reserve ~2/~3 for unnamed nodes and duplicate-name suffixes.
    const name = child.name?.replaceAll("~", "~0").replaceAll("/", "~1");
    const segment = name
      ? `${name}${nameCounts.get(child.name)! > 1 ? `~3${index}` : ""}`
      : `~2${index}`;
    const childPath = [...path, segment];
    const nodePath = childPath.join("/");
    assertUniqueNode(record, nodePath);
    record.nodes.set(nodePath, child);
    markObject(child, "renderNodePath", nodePath);
    indexModelNodes(record, child, childPath);
  });
}

function assertUniqueNode(record: ThreeRenderRecord, nodePath: string): void {
  if (record.nodes.has(nodePath)) {
    throw new GameError("renderer.duplicate_node", `Duplicate render node: ${nodePath}`, {
      objectId: record.id,
      nodePath
    });
  }
}

function createThreeObject(
  runtime: ThreeDriverRuntime,
  definition: RenderObjectDefinition | RenderNodeDefinition
): Object3D {
  if (definition.type === "container" || definition.type === "group") {
    return runtime.factories.createGroup();
  }
  if (definition.type === "light") {
    return runtime.factories.createLight(definition.props ? { props: definition.props } : {});
  }
  if (definition.type === "model") {
    return runtime.factories.createModel(
      definition.props
        ? { type: definition.type, props: definition.props }
        : { type: definition.type }
    );
  }

  return runtime.factories.createMesh(
    definition.props
      ? { type: definition.type, props: definition.props }
      : { type: definition.type }
  );
}

function markObject(object: Object3D, key: string, value: string): void {
  object.userData ??= {};
  object.userData[key] = value;
}
