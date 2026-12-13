import { GameError } from "@gamekits/core";
import type {
  RenderCommand,
  RenderNodePath,
  RenderObjectDefinition,
  RenderObjectHandle,
  RenderObjectId,
  RendererBootContext
} from "@gamekits/renderer-core";
import type { WgpuMeshRegistry } from "./assets";
import { createWgpuInstanceStore, type WgpuInstanceStore } from "./instance-buffer";
import {
  WGPU_BUILTIN_MESH_ID,
  WGPU_CAMERA_STRIDE,
  WGPU_INSTANCE_STRIDE,
  WGPU_ROUNDED_MESH_ID,
  type WgpuColorRgba,
  type WgpuMeshKind,
  type WgpuNativeHostBridge,
  type WgpuNativeObject,
  type WgpuRendererAdapter,
  type WgpuRendererNative,
  type WgpuRenderObjectState,
  type WgpuSurfaceHandle
} from "./types";

const SUPPORTED_OBJECT_TYPES = [
  "mesh",
  "model",
  "cube",
  "pillar",
  "plane",
  "sphere",
  "capsule",
  "container",
  "group",
  "debug.square"
] as const;

const DEFAULT_CLEAR_COLOR: WgpuColorRgba = [0.05, 0.07, 0.1, 1.0];
const DEFAULT_INSTANCE_COLOR: WgpuColorRgba = [0.75, 0.82, 0.9, 1.0];

export type WgpuRendererOptions = {
  id?: string;
  bridge: () => WgpuNativeHostBridge | undefined;
  meshRegistry: WgpuMeshRegistry;
  cameraBuffer: Float32Array;
  clearColor?: WgpuColorRgba;
  initialCapacity?: number;
  renderMode?: "immediate" | "manual";
};

export function createWgpuRenderer(options: WgpuRendererOptions): WgpuRendererAdapter {
  const rendererId = options.id ?? "renderer.wgpu";
  const renderMode = options.renderMode ?? "immediate";
  const store = createWgpuInstanceStore(rendererId, options.initialCapacity);
  let surface: WgpuSurfaceHandle | undefined;
  let bootContext: RendererBootContext<WgpuSurfaceHandle> | undefined;
  let nextObjectId = 0;
  let batchDepth = 0;
  let dirty = false;

  const requireBridge = (): WgpuNativeHostBridge => {
    const bridge = options.bridge();
    if (!bridge) {
      throw new GameError(
        "renderer.wgpu.bridge_unavailable",
        "Wgpu native host bridge is unavailable",
        { rendererId }
      );
    }
    return bridge;
  };

  const requireSurface = (): WgpuSurfaceHandle => {
    if (!surface) {
      throw new GameError(
        "renderer.wgpu.not_booted",
        "Wgpu renderer must be booted before accessing surface",
        { rendererId }
      );
    }
    return surface;
  };

  const emitDiagnostic = (type: string, payload: Record<string, unknown>): void => {
    try {
      bootContext?.onDiagnostic?.({ type, payload, source: rendererId });
    } catch {
      // Diagnostic listeners cannot disrupt native rendering or teardown.
    }
  };

  const submitNow = (): void => {
    const bridge = options.bridge();
    if (!bridge || !surface) {
      return;
    }
    dirty = false;
    const packed = store.packForSubmit();
    bridge.submitFrame(
      options.cameraBuffer,
      packed.buffer,
      packed.instanceCount,
      packed.batchData,
      packed.batchCount
    );
  };

  const requestSubmit = (): void => {
    dirty = true;
    if (renderMode === "manual" || batchDepth > 0) {
      return;
    }
    submitNow();
  };

  const batch = <T>(callback: () => T): T => {
    batchDepth += 1;
    try {
      return callback();
    } finally {
      batchDepth -= 1;
      if (batchDepth === 0 && dirty) {
        submitNow();
      }
    }
  };

  const flush = (): void => {
    if (dirty) {
      submitNow();
    }
  };

  const resolveMeshTarget = (
    type: string,
    props: Record<string, unknown>
  ): { meshId: number; meshKind: WgpuMeshKind; assetId?: string } => {
    if (typeof props.assetId === "string" && props.assetId.length > 0) {
      const meshId = options.meshRegistry.requireMeshId(props.assetId);
      return { meshId, meshKind: "mesh", assetId: props.assetId };
    }
    if (typeof props.meshId === "number" && Number.isInteger(props.meshId) && props.meshId >= 0) {
      return {
        meshId: props.meshId,
        meshKind: props.meshId === WGPU_BUILTIN_MESH_ID ? resolveMeshKind(type, props) : "mesh"
      };
    }
    const meshKind = resolveMeshKind(type, props);
    return { meshId: builtinMeshId(meshKind), meshKind };
  };

  const nativeApi: WgpuRendererNative = {
    get surface() {
      return requireSurface();
    },
    instanceStride: WGPU_INSTANCE_STRIDE,
    cameraStride: WGPU_CAMERA_STRIDE,
    instanceBuffer: () => store.buffer(),
    meshInstanceBuffer: (meshId) => store.meshBuffer(meshId),
    instanceCount: () => store.count(),
    meshInstanceCount: (meshId) => store.meshCount(meshId),
    meshBatches: () => store.batches(),
    cameraBuffer: () => options.cameraBuffer,
    getSlot: (objectId) => store.require(objectId).slot,
    object: (objectId) => store.require(objectId),
    resolveMeshId: (assetId) => options.meshRegistry.getMeshId(assetId),
    loadedMeshAssetIds: () => options.meshRegistry.assetIds(),
    setObjectMesh(objectId, target) {
      let nextMeshId = target.meshId;
      let nextMeshKind = target.meshKind;
      let nextAssetId = target.assetId;
      if (target.assetId !== undefined) {
        nextMeshId = options.meshRegistry.requireMeshId(target.assetId);
        nextMeshKind ??= "mesh";
      } else if (nextMeshId === undefined) {
        nextMeshId = builtinMeshId(nextMeshKind);
      }
      store.moveMesh(objectId, nextMeshId, nextMeshKind, nextAssetId);
      requestSubmit();
    },
    writeInstance(objectId, px, py, pz, rx, ry, rz, sx, sy, sz, r, g, b, a) {
      const record = store.require(objectId);
      store.writeSlotTransform(record.slot, px, py, pz, rx, ry, rz, sx, sy, sz, record.meshId);
      if (r !== undefined && g !== undefined && b !== undefined) {
        store.writeSlotColor(record.slot, r, g, b, a ?? 1, undefined, record.meshId);
      }
      requestSubmit();
    },
    writeSlotTransform(slot, px, py, pz, rx, ry, rz, sx, sy, sz) {
      store.writeSlotTransform(slot, px, py, pz, rx, ry, rz, sx, sy, sz);
      requestSubmit();
    },
    writeMeshSlotTransform(meshId, slot, px, py, pz, rx, ry, rz, sx, sy, sz) {
      store.writeSlotTransform(slot, px, py, pz, rx, ry, rz, sx, sy, sz, meshId);
      requestSubmit();
    },
    writeSlotColor(slot, r, g, b, a, emissive) {
      store.writeSlotColor(slot, r, g, b, a, emissive);
      requestSubmit();
    },
    writeMeshSlotColor(meshId, slot, r, g, b, a, emissive) {
      store.writeSlotColor(slot, r, g, b, a, emissive, meshId);
      requestSubmit();
    },
    applyObjectState(objectId, state) {
      const resolvedState: WgpuRenderObjectState =
        state.assetId !== undefined
          ? {
              ...state,
              meshId: options.meshRegistry.requireMeshId(state.assetId),
              meshKind: state.meshKind ?? "mesh"
            }
          : state.meshId === undefined &&
              state.meshKind !== undefined &&
              (builtinMeshId(state.meshKind) === WGPU_ROUNDED_MESH_ID ||
                store.require(objectId).meshId === WGPU_ROUNDED_MESH_ID)
            ? { ...state, meshId: builtinMeshId(state.meshKind) }
            : state;
      store.applyState(objectId, resolvedState);
      requestSubmit();
    },
    markDirty() {
      requestSubmit();
    },
    batch,
    flush,
    setTitle(title) {
      options.bridge()?.setTitle?.(title);
    },
    submitUiSnapshot(snapshot) {
      options.bridge()?.submitUiSnapshot?.(JSON.stringify(snapshot));
    },
    pollUiActions() {
      return options.bridge()?.pollUiActions?.() ?? [];
    },
    setMaterialPreset(preset) {
      options.bridge()?.setMaterialPreset?.(preset);
    },
    setLighting(lighting) {
      options.bridge()?.setLighting?.(lighting);
    },
    submitDrawList2d(drawList) {
      options.bridge()?.submitDrawList2d?.(drawList);
    },
    submitAnimationPoses(poses) {
      options.bridge()?.submitAnimationPoses?.(poses);
    },
    loadTextureBytes(assetId, bytes, textureOptions) {
      return options.bridge()?.loadTextureBytes?.(assetId, bytes, textureOptions);
    },
    unloadTexture(assetId) {
      options.bridge()?.unloadTexture?.(assetId);
    },
    frameStats() {
      return options.bridge()?.getFrameStats?.();
    },
    hostInfo() {
      return options.bridge()?.getHostInfo?.();
    }
  };

  return {
    id: rendererId,
    kind: "wgpu",
    async boot(ctx) {
      if (surface) {
        return;
      }
      bootContext = ctx;
      const bridge = requireBridge();
      const width = Math.max(1, Math.trunc(ctx.width));
      const height = Math.max(1, Math.trunc(ctx.height));
      surface =
        ctx.container ??
        bridge.init({
          width,
          height,
          clearColor: options.clearColor ?? DEFAULT_CLEAR_COLOR
        });
      emitDiagnostic("renderer.booted", {
        rendererId,
        backend: surface.backend,
        width: surface.width,
        height: surface.height
      });
    },
    destroy() {
      emitDiagnostic("renderer.destroyed", { rendererId });
      store.clear();
      surface = undefined;
      dirty = false;
      batchDepth = 0;
      bootContext = undefined;
    },
    resize(width, height) {
      const w = Math.max(1, Math.trunc(width));
      const h = Math.max(1, Math.trunc(height));
      const current = requireSurface();
      current.width = w;
      current.height = h;
      requireBridge().resize(w, h);
      emitDiagnostic("renderer.resized", { rendererId, width: w, height: h });
    },
    getView() {
      return requireSurface();
    },
    createObject(definition: RenderObjectDefinition): RenderObjectId {
      if (
        !SUPPORTED_OBJECT_TYPES.includes(definition.type as (typeof SUPPORTED_OBJECT_TYPES)[number])
      ) {
        throw new GameError(
          "renderer.unsupported_object_type",
          `Renderer does not support render object type: ${definition.type}`,
          { rendererId, objectType: definition.type }
        );
      }
      const objectId = definition.id ?? `wgpu-object-${nextObjectId}`;
      nextObjectId += 1;
      const props = definition.props ?? {};
      const target = resolveMeshTarget(definition.type, props);
      const color = resolveColor(props, definition.alpha);
      const emissive = readNumericProp(props, "emissive", 0);

      store.allocate({
        id: objectId,
        type: definition.type,
        meshId: target.meshId,
        assetId: target.assetId,
        meshKind: target.meshKind,
        px: definition.transform?.position?.x ?? 0,
        py: definition.transform?.position?.y ?? 0,
        pz: definition.transform?.position?.z ?? 0,
        rx: definition.transform?.rotation?.x ?? 0,
        ry: definition.transform?.rotation?.y ?? 0,
        rz: definition.transform?.rotation?.z ?? 0,
        sx: definition.transform?.scale?.x ?? readNumericProp(props, "width", 1),
        sy: definition.transform?.scale?.y ?? readNumericProp(props, "height", 1),
        sz: definition.transform?.scale?.z ?? readNumericProp(props, "depth", 1),
        color,
        emissive,
        visible: definition.visible ?? true
      });

      emitDiagnostic("renderer.object_created", {
        rendererId,
        objectId,
        type: definition.type,
        meshId: target.meshId,
        meshKind: target.meshKind
      });
      requestSubmit();
      return objectId;
    },
    destroyObject(objectId) {
      store.remove(objectId);
      emitDiagnostic("renderer.object_destroyed", { rendererId, objectId });
      requestSubmit();
    },
    command(objectId: RenderObjectId, command: RenderCommand) {
      store.require(objectId);
      applyWgpuCommand(rendererId, objectId, command, store, options.meshRegistry);
      requestSubmit();
    },
    native(): WgpuRendererNative {
      return nativeApi;
    },
    getObjectHandle(objectId): RenderObjectHandle<WgpuNativeObject, unknown> {
      const record = store.require(objectId);
      return {
        id: objectId,
        type: record.type,
        native: record,
        escaped: true
      };
    },
    getNodeHandle(
      objectId: RenderObjectId,
      nodePath: RenderNodePath
    ): RenderObjectHandle<WgpuNativeObject, unknown> {
      const record = store.require(objectId);
      if (nodePath === "" || nodePath === "root") {
        return {
          id: objectId,
          type: record.type,
          native: record,
          escaped: true
        };
      }
      throw new GameError(
        "renderer.missing_node",
        `Missing render node '${nodePath}' on object '${objectId}'`,
        { rendererId, objectId, nodePath }
      );
    }
  };
}

function applyWgpuCommand(
  rendererId: string,
  objectId: RenderObjectId,
  command: RenderCommand,
  store: WgpuInstanceStore,
  meshRegistry: WgpuMeshRegistry
): void {
  const args = command.args ?? {};
  switch (command.type) {
    case "transform.set": {
      const state: WgpuRenderObjectState = {};
      if (isVec3(args.position)) state.position = args.position;
      if (isVec3(args.rotation)) state.rotation = args.rotation;
      if (isVec3(args.scale)) state.scale = args.scale;
      store.applyState(objectId, state);
      return;
    }
    case "visibility.set": {
      if (typeof args.visible === "boolean") {
        store.applyState(objectId, { visible: args.visible });
      }
      return;
    }
    case "color.set": {
      const color = resolveColor(args, undefined);
      const emissive = typeof args.emissive === "number" ? args.emissive : undefined;
      store.applyState(objectId, {
        color,
        ...(emissive === undefined ? {} : { emissive })
      });
      return;
    }
    case "mesh.set": {
      if (typeof args.assetId === "string" && args.assetId.length > 0) {
        const meshId = meshRegistry.requireMeshId(args.assetId);
        store.moveMesh(objectId, meshId, "mesh", args.assetId);
      } else if (typeof args.meshId === "number") {
        store.moveMesh(
          objectId,
          args.meshId,
          args.meshId === WGPU_BUILTIN_MESH_ID ? "cube" : "mesh"
        );
      }
      return;
    }
    case "animation.play":
      return;
    default:
      throw new GameError(
        "renderer.unsupported_command",
        `Unsupported render command: ${command.type}`,
        { rendererId, objectId, commandType: command.type }
      );
  }
}

function resolveMeshKind(type: string, props: Record<string, unknown>): WgpuMeshKind {
  const propMesh = props.mesh;
  if (
    propMesh === "cube" ||
    propMesh === "pillar" ||
    propMesh === "plane" ||
    propMesh === "mesh" ||
    propMesh === "sphere" ||
    propMesh === "capsule"
  ) {
    return propMesh;
  }
  if (type === "pillar" || type === "plane" || type === "sphere" || type === "capsule") return type;
  if (type === "model") return "mesh";
  return "cube";
}

function builtinMeshId(kind: WgpuMeshKind | undefined): number {
  return kind === "sphere" || kind === "capsule" ? WGPU_ROUNDED_MESH_ID : WGPU_BUILTIN_MESH_ID;
}

function parseHexColor(raw: string, alphaOverride: number | undefined): WgpuColorRgba | undefined {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("#")) return undefined;
  const hex = trimmed.slice(1);
  if (hex.length === 3 || hex.length === 4) {
    const r = Number.parseInt(hex[0]! + hex[0]!, 16);
    const g = Number.parseInt(hex[1]! + hex[1]!, 16);
    const b = Number.parseInt(hex[2]! + hex[2]!, 16);
    const a =
      hex.length === 4 ? Number.parseInt(hex[3]! + hex[3]!, 16) / 255 : (alphaOverride ?? 1);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return undefined;
    return [r / 255, g / 255, b / 255, a];
  }
  if (hex.length === 6 || hex.length === 8) {
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : (alphaOverride ?? 1);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return undefined;
    return [r / 255, g / 255, b / 255, a];
  }
  return undefined;
}

function resolveColor(
  props: Record<string, unknown>,
  alphaOverride: number | undefined
): WgpuColorRgba {
  const raw = props.color;
  if (
    Array.isArray(raw) &&
    raw.length >= 3 &&
    typeof raw[0] === "number" &&
    typeof raw[1] === "number" &&
    typeof raw[2] === "number"
  ) {
    const a = typeof raw[3] === "number" ? raw[3] : (alphaOverride ?? 1);
    return [raw[0], raw[1], raw[2], a];
  }
  if (typeof raw === "string") {
    const parsed = parseHexColor(raw, alphaOverride);
    if (parsed) return parsed;
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const hex = Math.trunc(raw) >>> 0;
    const r = ((hex >> 16) & 0xff) / 255;
    const g = ((hex >> 8) & 0xff) / 255;
    const b = (hex & 0xff) / 255;
    return [r, g, b, alphaOverride ?? 1];
  }
  return [
    DEFAULT_INSTANCE_COLOR[0],
    DEFAULT_INSTANCE_COLOR[1],
    DEFAULT_INSTANCE_COLOR[2],
    alphaOverride ?? DEFAULT_INSTANCE_COLOR[3]
  ];
}

function readNumericProp(props: Record<string, unknown>, key: string, fallback: number): number {
  const value = props[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function isVec3(value: unknown): value is { x?: number; y?: number; z?: number } {
  return typeof value === "object" && value !== null;
}
