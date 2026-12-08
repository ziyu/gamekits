import { GameError } from "@gamekits/core";
import type {
  RenderCommand,
  RenderNodePath,
  RenderObjectDefinition,
  RenderObjectHandle,
  RenderObjectId,
  RendererBootContext
} from "@gamekits/renderer-core";
import { createWgpuInstanceStore, type WgpuInstanceStore } from "./instance-buffer";
import {
  WGPU_CAMERA_STRIDE,
  WGPU_INSTANCE_STRIDE,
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
  "cube",
  "pillar",
  "plane",
  "container",
  "group",
  "debug.square"
] as const;

const DEFAULT_CLEAR_COLOR: WgpuColorRgba = [0.05, 0.07, 0.1, 1.0];
const DEFAULT_INSTANCE_COLOR: WgpuColorRgba = [0.75, 0.82, 0.9, 1.0];

export type WgpuRendererOptions = {
  id?: string;
  bridge: () => WgpuNativeHostBridge | undefined;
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
    bridge.submitFrame(options.cameraBuffer, store.buffer(), store.count());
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

  const nativeApi: WgpuRendererNative = {
    get surface() {
      return requireSurface();
    },
    instanceStride: WGPU_INSTANCE_STRIDE,
    cameraStride: WGPU_CAMERA_STRIDE,
    instanceBuffer: () => store.buffer(),
    instanceCount: () => store.count(),
    cameraBuffer: () => options.cameraBuffer,
    getSlot: (objectId) => store.require(objectId).slot,
    object: (objectId) => store.require(objectId),
    writeInstance(objectId, px, py, pz, rx, ry, rz, sx, sy, sz, r, g, b, a) {
      const record = store.require(objectId);
      store.writeSlotTransform(record.slot, px, py, pz, rx, ry, rz, sx, sy, sz);
      if (r !== undefined && g !== undefined && b !== undefined) {
        store.writeSlotColor(record.slot, r, g, b, a ?? 1);
      }
      requestSubmit();
    },
    writeSlotTransform(slot, px, py, pz, rx, ry, rz, sx, sy, sz) {
      store.writeSlotTransform(slot, px, py, pz, rx, ry, rz, sx, sy, sz);
      requestSubmit();
    },
    writeSlotColor(slot, r, g, b, a, emissive) {
      store.writeSlotColor(slot, r, g, b, a, emissive);
      requestSubmit();
    },
    applyObjectState(objectId, state) {
      store.applyState(objectId, state);
      requestSubmit();
    },
    markDirty() {
      requestSubmit();
    },
    batch,
    flush,
    setTitle(title) {
      options.bridge()?.setTitle?.(title);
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
      surface =
        ctx.container ??
        bridge.init({
          width: ctx.width,
          height: ctx.height,
          clearColor: options.clearColor ?? DEFAULT_CLEAR_COLOR
        });
      emitDiagnostic("renderer.booted", {
        rendererId,
        width: ctx.width,
        height: ctx.height,
        backend: surface.backend
      });
    },
    destroy() {
      emitDiagnostic("renderer.destroyed", { rendererId });
      store.clear();
      dirty = false;
      batchDepth = 0;
      surface = undefined;
      bootContext = undefined;
    },
    getView() {
      return requireSurface();
    },
    resize(width, height) {
      const current = requireSurface();
      current.width = width;
      current.height = height;
      requireBridge().resize(width, height);
      emitDiagnostic("renderer.resized", { rendererId, width, height });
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
      const meshKind = resolveMeshKind(definition.type, props);
      const color = resolveColor(props, definition.alpha);
      const emissive = typeof props.emissive === "number" ? props.emissive : 0;
      const t = definition.transform;

      store.allocate({
        id: objectId,
        type: definition.type,
        meshKind,
        px: t?.position?.x ?? 0,
        py: t?.position?.y ?? 0,
        pz: t?.position?.z ?? 0,
        rx: t?.rotation?.x ?? 0,
        ry: t?.rotation?.y ?? 0,
        rz: t?.rotation?.z ?? 0,
        sx: t?.scale?.x ?? readNumericProp(props, "width", 1),
        sy: t?.scale?.y ?? readNumericProp(props, "height", 1),
        sz: t?.scale?.z ?? readNumericProp(props, "depth", 1),
        color,
        emissive,
        visible: definition.visible ?? true
      });

      emitDiagnostic("renderer.object_created", {
        rendererId,
        objectId,
        type: definition.type,
        meshKind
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
      applyWgpuCommand(rendererId, objectId, command, store);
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
  store: WgpuInstanceStore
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
  if (propMesh === "cube" || propMesh === "pillar" || propMesh === "plane") {
    return propMesh;
  }
  if (type === "pillar") return "pillar";
  if (type === "plane") return "plane";
  return "cube";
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
