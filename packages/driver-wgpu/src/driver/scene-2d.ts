import { GameError } from "@gamekits/core";
import {
  RENDER_TARGET_STATE_COMMAND,
  type RenderCommand,
  type RenderNodeDefinition,
  type RenderNodePath,
  type RenderObjectDefinition,
  type RenderObjectHandle,
  type RenderObjectId,
  type RenderObjectProps,
  type RendererAdapter,
  type RendererBootContext,
  type RenderTargetState
} from "@gamekits/renderer-core";
import type { WgpuColorRgba, WgpuDraw2DCommand, WgpuDrawList2D } from "./types";

export type Wgpu2DSceneNodeRecord = {
  readonly id: string;
  readonly path: string;
  readonly type: string;
  readonly order: number;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  alpha: number;
  visible: boolean;
  depth: number;
  width: number;
  height: number;
  tint: number;
  textureId: string | undefined;
  spriteFrame?: { uv: readonly [number, number, number, number]; weight: number };
  props: RenderObjectProps;
  children: Wgpu2DSceneNodeRecord[];
};

export type Wgpu2DSceneCamera = {
  x: number;
  y: number;
  zoom: number;
  viewport: {
    width: number;
    height: number;
  };
};

export type Wgpu2DSceneBuildOptions = {
  backgroundColor?: WgpuColorRgba;
  beforeCommands?: readonly WgpuDraw2DCommand[];
  afterCommands?: readonly WgpuDraw2DCommand[];
  isTextureLoaded?: (assetId: string) => boolean;
};

export type Wgpu2DSceneNative = {
  applyObjectState(objectId: RenderObjectId, state: RenderTargetState): void;
  applyNodeState(
    objectId: RenderObjectId,
    nodePath: RenderNodePath,
    state: RenderTargetState
  ): void;
  objectCount(): number;
  nodeCount(): number;
  listObjectIds(): RenderObjectId[];
  getNode(objectId: RenderObjectId, nodePath?: RenderNodePath): Wgpu2DSceneNodeRecord | undefined;
  inspectNodes(): Array<{
    objectId: RenderObjectId;
    path: string;
    type: string;
    textureId?: string;
    tint: number;
    alpha: number;
    visible: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
    depth: number;
  }>;
  buildDrawList2D(camera: Wgpu2DSceneCamera, options?: Wgpu2DSceneBuildOptions): WgpuDrawList2D;
};

export type Wgpu2DSceneRenderer = RendererAdapter<
  Wgpu2DSceneNative,
  Wgpu2DSceneNodeRecord,
  unknown
>;

type RootObjectEntry = {
  id: RenderObjectId;
  root: Wgpu2DSceneNodeRecord;
  nodesByPath: Map<string, Wgpu2DSceneNodeRecord>;
};

const DEFAULT_BG: WgpuColorRgba = [0.055, 0.082, 0.114, 1.0];

function normalizePath(path: RenderNodePath): string {
  return Array.isArray(path) ? path.join("/") : path;
}

function readNum(props: RenderObjectProps | undefined, key: string): number | undefined {
  const value = props?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseTintNumber(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.trunc(raw) & 0xffffff;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.startsWith("#")) {
      const hex = trimmed.slice(1);
      if (hex.length === 3) {
        const expanded = hex[0]! + hex[0]! + hex[1]! + hex[1]! + hex[2]! + hex[2]!;
        const parsed = Number.parseInt(expanded, 16);
        return Number.isNaN(parsed) ? undefined : parsed & 0xffffff;
      }
      if (hex.length >= 6) {
        const parsed = Number.parseInt(hex.slice(0, 6), 16);
        return Number.isNaN(parsed) ? undefined : parsed & 0xffffff;
      }
    }
  }
  return undefined;
}

function tintToRgba(tint: number, alpha: number): WgpuColorRgba {
  const clamped = Math.max(0, Math.min(1, alpha));
  return [((tint >> 16) & 0xff) / 255, ((tint >> 8) & 0xff) / 255, (tint & 0xff) / 255, clamped];
}

function applyStateToNode(node: Wgpu2DSceneNodeRecord, state: RenderTargetState): void {
  const pos = state.transform?.position;
  if (pos) {
    if (pos.x !== undefined) node.x = pos.x;
    if (pos.y !== undefined) node.y = pos.y;
  }
  const rot = state.transform?.rotation;
  if (rot?.z !== undefined) {
    node.rotation = rot.z;
  }
  const scale = state.transform?.scale;
  if (scale) {
    if (scale.x !== undefined) node.scaleX = scale.x;
    if (scale.y !== undefined) node.scaleY = scale.y;
  }
  if (state.alpha !== undefined) {
    node.alpha = state.alpha;
  }
  if (state.visible !== undefined) {
    node.visible = state.visible;
  }
  if (state.props) {
    Object.assign(node.props, state.props);
    const width = readNum(state.props, "width");
    if (width !== undefined) node.width = width;
    const height = readNum(state.props, "height");
    if (height !== undefined) node.height = height;
    const depth = readNum(state.props, "depth");
    if (depth !== undefined) node.depth = depth;
    const tint = parseTintNumber(state.props.tint ?? state.props.color);
    if (tint !== undefined) node.tint = tint;
    if (typeof state.props.textureId === "string") {
      node.textureId = state.props.textureId;
    }
  }
}

export function createWgpu2DSceneRenderer(id = "renderer.wgpu.2d"): Wgpu2DSceneRenderer {
  const objects = new Map<RenderObjectId, RootObjectEntry>();
  let nextObjectId = 0;
  let nextNodeOrder = 0;
  let bootContext: RendererBootContext | undefined;

  const buildNode = (
    def: RenderObjectDefinition | RenderNodeDefinition,
    parentPath: string,
    isRoot: boolean,
    index: number,
    map: Map<string, Wgpu2DSceneNodeRecord>
  ): Wgpu2DSceneNodeRecord => {
    const nodeId = def.id ?? `node-${index}`;
    const path = isRoot ? nodeId : parentPath ? `${parentPath}/${nodeId}` : nodeId;
    const props = { ...def.props };
    const width = readNum(props, "width") ?? 32;
    const height = readNum(props, "height") ?? 32;
    const depth = readNum(props, "depth") ?? 0;
    const tint = parseTintNumber(props.tint ?? props.color) ?? 0xffffff;
    const textureId = typeof props.textureId === "string" ? props.textureId : undefined;
    const record: Wgpu2DSceneNodeRecord = {
      id: nodeId,
      path,
      type: def.type,
      order: nextNodeOrder++,
      x: def.transform?.position?.x ?? 0,
      y: def.transform?.position?.y ?? 0,
      rotation: def.transform?.rotation?.z ?? 0,
      scaleX: def.transform?.scale?.x ?? 1,
      scaleY: def.transform?.scale?.y ?? 1,
      alpha: def.alpha ?? 1,
      visible: def.visible ?? true,
      depth,
      width,
      height,
      tint,
      textureId,
      props,
      children: []
    };
    if (!isRoot) {
      map.set(path, record);
    }
    if (def.children) {
      const childPrefix = isRoot ? "" : path;
      for (let i = 0; i < def.children.length; i += 1) {
        const child = def.children[i]!;
        const childRecord = buildNode(child, childPrefix, false, i, map);
        record.children.push(childRecord);
      }
    }
    return record;
  };

  const requireEntry = (objectId: RenderObjectId): RootObjectEntry => {
    const entry = objects.get(objectId);
    if (!entry) {
      throw new GameError("renderer.unknown_object", `Unknown render object: ${objectId}`, {
        rendererId: id,
        objectId
      });
    }
    return entry;
  };

  const resolveNode = (
    entry: RootObjectEntry,
    nodePath?: RenderNodePath
  ): Wgpu2DSceneNodeRecord | undefined => {
    if (nodePath === undefined) return entry.root;
    return entry.nodesByPath.get(normalizePath(nodePath));
  };

  const countTree = (node: Wgpu2DSceneNodeRecord): number => {
    let total = 1;
    for (const child of node.children) total += countTree(child);
    return total;
  };

  const nativeApi: Wgpu2DSceneNative = {
    applyObjectState(objectId, state) {
      const entry = requireEntry(objectId);
      applyStateToNode(entry.root, state);
    },
    applyNodeState(objectId, nodePath, state) {
      const entry = requireEntry(objectId);
      const node = resolveNode(entry, nodePath);
      if (node) {
        applyStateToNode(node, state);
      }
    },
    objectCount() {
      return objects.size;
    },
    nodeCount() {
      let total = 0;
      for (const entry of objects.values()) {
        total += countTree(entry.root);
      }
      return total;
    },
    listObjectIds() {
      return [...objects.keys()];
    },
    getNode(objectId, nodePath) {
      const entry = objects.get(objectId);
      if (!entry) return undefined;
      return resolveNode(entry, nodePath);
    },
    inspectNodes() {
      const out: ReturnType<Wgpu2DSceneNative["inspectNodes"]> = [];
      const walk = (
        objectId: RenderObjectId,
        node: Wgpu2DSceneNodeRecord,
        px: number,
        py: number,
        pRot: number,
        pSx: number,
        pSy: number,
        pAlpha: number,
        pVis: boolean,
        pDepth: number
      ) => {
        const cos = Math.cos(pRot);
        const sin = Math.sin(pRot);
        const lx = node.x * pSx;
        const ly = node.y * pSy;
        const wx = px + cos * lx - sin * ly;
        const wy = py + sin * lx + cos * ly;
        const wRot = pRot + node.rotation;
        const wSx = pSx * node.scaleX;
        const wSy = pSy * node.scaleY;
        const wAlpha = pAlpha * node.alpha;
        const wVis = pVis && node.visible;
        const wDepth = pDepth + node.depth;
        out.push({
          objectId,
          path: node.path,
          type: node.type,
          ...(node.textureId !== undefined ? { textureId: node.textureId } : {}),
          tint: node.tint,
          alpha: wAlpha,
          visible: wVis,
          x: wx,
          y: wy,
          width: node.width * Math.abs(wSx),
          height: node.height * Math.abs(wSy),
          depth: wDepth
        });
        for (const child of node.children) {
          walk(objectId, child, wx, wy, wRot, wSx, wSy, wAlpha, wVis, wDepth);
        }
      };
      for (const entry of objects.values()) {
        walk(entry.id, entry.root, 0, 0, 0, 1, 1, 1, true, 0);
      }
      return out;
    },
    buildDrawList2D(camera, options) {
      type DrawItem = { depth: number; order: number; command: WgpuDraw2DCommand };
      const items: DrawItem[] = [];

      const emitNode = (
        node: Wgpu2DSceneNodeRecord,
        px: number,
        py: number,
        pRot: number,
        pSx: number,
        pSy: number,
        pAlpha: number,
        pVis: boolean,
        pDepth: number
      ) => {
        const wVis = pVis && node.visible;
        const wAlpha = pAlpha * node.alpha;
        if (!wVis || wAlpha <= 0.001) return;

        const cos = Math.cos(pRot);
        const sin = Math.sin(pRot);
        const lx = node.x * pSx;
        const ly = node.y * pSy;
        const wx = px + cos * lx - sin * ly;
        const wy = py + sin * lx + cos * ly;
        const wRot = pRot + node.rotation;
        const wSx = pSx * node.scaleX;
        const wSy = pSy * node.scaleY;
        const wDepth = pDepth + node.depth;

        if (
          node.type === "sprite" ||
          node.type === "animated-sprite" ||
          node.type === "debug.square" ||
          node.type === "rect"
        ) {
          if (node.type === "animated-sprite" && !node.spriteFrame) return;
          const w = Math.max(1, node.width * Math.abs(wSx));
          const h = Math.max(1, node.height * Math.abs(wSy));
          const color = tintToRgba(node.tint, wAlpha * (node.spriteFrame?.weight ?? 1));
          const texId = node.textureId;
          if (texId && options?.isTextureLoaded?.(texId)) {
            items.push({
              depth: wDepth,
              order: node.order,
              command: {
                op: "sprite",
                assetId: texId,
                ...(node.spriteFrame ? { uv: node.spriteFrame.uv } : {}),
                x: wx - w / 2,
                y: wy - h / 2,
                w,
                h,
                tint: color,
                ...(Math.abs(wRot) > 0.0005 ? { rotation: wRot } : {})
              }
            });
          } else if (node.type === "animated-sprite") {
            return;
          } else if (texId && texId.includes("ring")) {
            const radius = Math.max(2, Math.min(w, h) * 0.375);
            items.push({
              depth: wDepth,
              order: node.order,
              command: {
                op: "circle",
                x: wx,
                y: wy,
                radius,
                stroke: color,
                strokeWidth: Math.max(1.5, Math.min(w, h) * 0.11)
              }
            });
          } else {
            items.push({
              depth: wDepth,
              order: node.order,
              command: {
                op: "rect",
                x: wx - w / 2,
                y: wy - h / 2,
                w,
                h,
                fill: color,
                rounding: Math.min(w, h) * 0.125,
                ...(Math.abs(wRot) > 0.0005 ? { rotation: wRot } : {})
              }
            });
          }
        } else if (node.type === "circle") {
          const radius = Math.max(
            1,
            (readNum(node.props, "radius") ?? node.width / 2) * Math.abs(wSx)
          );
          const color = tintToRgba(node.tint, wAlpha);
          const strokeWidth = readNum(node.props, "strokeWidth");
          items.push({
            depth: wDepth,
            order: node.order,
            command: {
              op: "circle",
              x: wx,
              y: wy,
              radius,
              ...(strokeWidth !== undefined ? { stroke: color, strokeWidth } : { fill: color })
            }
          });
        } else if (node.type === "text" && typeof node.props.text === "string") {
          items.push({
            depth: wDepth,
            order: node.order,
            command: {
              op: "text",
              x: wx,
              y: wy,
              text: node.props.text,
              size: readNum(node.props, "size") ?? 12,
              color: tintToRgba(node.tint, wAlpha)
            }
          });
        }

        for (const child of node.children) {
          emitNode(child, wx, wy, wRot, wSx, wSy, wAlpha, wVis, wDepth);
        }
      };

      for (const entry of objects.values()) {
        emitNode(entry.root, 0, 0, 0, 1, 1, 1, true, 0);
      }

      items.sort((a, b) => (a.depth !== b.depth ? a.depth - b.depth : a.order - b.order));

      const commands: WgpuDraw2DCommand[] = [];
      if (options?.beforeCommands) {
        commands.push(...options.beforeCommands);
      }
      for (const item of items) {
        commands.push(item.command);
      }
      if (options?.afterCommands) {
        commands.push(...options.afterCommands);
      }

      return {
        viewport: {
          logicalWidth: camera.viewport.width,
          logicalHeight: camera.viewport.height,
          cameraX: camera.x,
          cameraY: camera.y,
          zoom: camera.zoom,
          backgroundColor: options?.backgroundColor ?? DEFAULT_BG
        },
        commands
      };
    }
  };

  return {
    id,
    kind: "wgpu-2d",
    async boot(ctx) {
      bootContext = ctx;
      bootContext.onDiagnostic?.({
        type: "renderer.booted",
        payload: { rendererId: id, width: ctx.width, height: ctx.height },
        source: id
      });
    },
    destroy() {
      objects.clear();
      bootContext = undefined;
    },
    getView() {
      return undefined;
    },
    resize() {},
    createObject(definition) {
      const objectId = definition.id ?? `wgpu2d-object-${nextObjectId}`;
      nextObjectId += 1;
      const finalId = objects.has(objectId) ? `${objectId}-${nextObjectId}` : objectId;
      const nodesByPath = new Map<string, Wgpu2DSceneNodeRecord>();
      const root = buildNode({ ...definition, id: finalId }, "", true, 0, nodesByPath);
      objects.set(finalId, { id: finalId, root, nodesByPath });
      bootContext?.onDiagnostic?.({
        type: "renderer.object_created",
        payload: { rendererId: id, objectId: finalId, type: definition.type },
        source: id
      });
      return finalId;
    },
    destroyObject(objectId) {
      objects.delete(objectId);
      bootContext?.onDiagnostic?.({
        type: "renderer.object_destroyed",
        payload: { rendererId: id, objectId },
        source: id
      });
    },
    command(objectId, command: RenderCommand) {
      if (command.type !== RENDER_TARGET_STATE_COMMAND) return;
      const entry = requireEntry(objectId);
      const target = resolveNode(entry, command.target);
      if (target) {
        applyStateToNode(target, (command.args ?? {}) as RenderTargetState);
      }
    },
    getObjectHandle(objectId): RenderObjectHandle<Wgpu2DSceneNodeRecord, unknown> {
      const entry = requireEntry(objectId);
      return {
        id: objectId,
        type: entry.root.type,
        native: entry.root
      };
    },
    getNodeHandle(objectId, nodePath): RenderObjectHandle<Wgpu2DSceneNodeRecord, unknown> {
      const entry = requireEntry(objectId);
      const node = resolveNode(entry, nodePath);
      if (!node) {
        throw new GameError(
          "renderer.unknown_node",
          `Unknown render node ${normalizePath(nodePath)} on ${objectId}`,
          { rendererId: id, objectId, nodePath }
        );
      }
      return {
        id: objectId,
        type: node.type,
        native: node
      };
    },
    native() {
      return nativeApi;
    }
  };
}
