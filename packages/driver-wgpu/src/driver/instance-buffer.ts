import { GameError } from "@gamekits/core";
import type { RenderObjectId } from "@gamekits/renderer-core";
import {
  WGPU_INSTANCE_STRIDE,
  WGPU_MESH_KIND_ID,
  type WgpuColorRgba,
  type WgpuMeshKind,
  type WgpuNativeObject,
  type WgpuRenderObjectState
} from "./types";

const DEFAULT_INITIAL_CAPACITY = 256;

export type WgpuInstanceCreateParams = {
  id: RenderObjectId;
  type: string;
  meshKind: WgpuMeshKind;
  px: number;
  py: number;
  pz: number;
  rx: number;
  ry: number;
  rz: number;
  sx: number;
  sy: number;
  sz: number;
  color: WgpuColorRgba;
  emissive: number;
  visible: boolean;
};

export type WgpuInstanceStore = {
  buffer(): Float32Array;
  count(): number;
  capacity(): number;
  has(id: RenderObjectId): boolean;
  get(id: RenderObjectId): WgpuNativeObject | undefined;
  require(id: RenderObjectId): WgpuNativeObject;
  allocate(params: WgpuInstanceCreateParams): WgpuNativeObject;
  remove(id: RenderObjectId): void;
  writeSlotTransform(
    slot: number,
    px: number,
    py: number,
    pz: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number
  ): void;
  writeSlotColor(slot: number, r: number, g: number, b: number, a: number, emissive?: number): void;
  applyState(id: RenderObjectId, state: WgpuRenderObjectState): void;
  clear(): void;
};

export function createWgpuInstanceStore(
  rendererId: string,
  initialCapacity = DEFAULT_INITIAL_CAPACITY
): WgpuInstanceStore {
  let cap = Math.max(16, Math.trunc(initialCapacity));
  let data = new Float32Array(cap * WGPU_INSTANCE_STRIDE);
  let activeCount = 0;
  const byId = new Map<RenderObjectId, WgpuNativeObject>();
  const slotToObject: WgpuNativeObject[] = [];

  const ensureCapacity = (needed: number): void => {
    if (needed <= cap) {
      return;
    }
    let nextCap = cap;
    while (nextCap < needed) {
      nextCap *= 2;
    }
    const nextData = new Float32Array(nextCap * WGPU_INSTANCE_STRIDE);
    nextData.set(data.subarray(0, activeCount * WGPU_INSTANCE_STRIDE));
    data = nextData;
    cap = nextCap;
  };

  const requireObject = (id: RenderObjectId): WgpuNativeObject => {
    const record = byId.get(id);
    if (!record) {
      throw new GameError("renderer.missing_object", `Missing render object: ${id}`, {
        rendererId,
        objectId: id
      });
    }
    return record;
  };

  const writeSlotTransform = (
    slot: number,
    px: number,
    py: number,
    pz: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number
  ): void => {
    if (slot < 0 || slot >= activeCount) {
      throw new GameError("renderer.wgpu.invalid_slot", `Invalid instance slot: ${slot}`, {
        rendererId,
        slot,
        activeCount
      });
    }
    const base = slot * WGPU_INSTANCE_STRIDE;
    data[base] = px;
    data[base + 1] = py;
    data[base + 2] = pz;
    data[base + 4] = rx;
    data[base + 5] = ry;
    data[base + 6] = rz;
    data[base + 8] = sx;
    data[base + 9] = sy;
    data[base + 10] = sz;
  };

  const writeSlotColor = (
    slot: number,
    r: number,
    g: number,
    b: number,
    a: number,
    emissive?: number
  ): void => {
    if (slot < 0 || slot >= activeCount) {
      throw new GameError("renderer.wgpu.invalid_slot", `Invalid instance slot: ${slot}`, {
        rendererId,
        slot,
        activeCount
      });
    }
    const base = slot * WGPU_INSTANCE_STRIDE;
    if (emissive !== undefined) {
      data[base + 11] = emissive;
    }
    data[base + 12] = r;
    data[base + 13] = g;
    data[base + 14] = b;
    data[base + 15] = a;
  };

  return {
    buffer: () => data,
    count: () => activeCount,
    capacity: () => cap,
    has: (id) => byId.has(id),
    get: (id) => byId.get(id),
    require: requireObject,
    allocate(params) {
      if (byId.has(params.id)) {
        throw new GameError("renderer.duplicate_object", `Duplicate render object: ${params.id}`, {
          rendererId,
          objectId: params.id
        });
      }

      const slot = activeCount;
      ensureCapacity(slot + 1);
      activeCount += 1;

      const record: WgpuNativeObject = {
        id: params.id,
        type: params.type,
        slot,
        meshKind: params.meshKind,
        visible: params.visible
      };
      byId.set(params.id, record);
      slotToObject[slot] = record;

      const base = slot * WGPU_INSTANCE_STRIDE;
      data[base] = params.px;
      data[base + 1] = params.py;
      data[base + 2] = params.pz;
      data[base + 3] = WGPU_MESH_KIND_ID[params.meshKind];
      data[base + 4] = params.rx;
      data[base + 5] = params.ry;
      data[base + 6] = params.rz;
      data[base + 7] = params.visible ? 1 : 0;
      data[base + 8] = params.sx;
      data[base + 9] = params.sy;
      data[base + 10] = params.sz;
      data[base + 11] = params.emissive;
      data[base + 12] = params.color[0];
      data[base + 13] = params.color[1];
      data[base + 14] = params.color[2];
      data[base + 15] = params.color[3];

      return record;
    },
    remove(id) {
      const record = requireObject(id);
      const removedSlot = record.slot;
      const lastSlot = activeCount - 1;

      if (removedSlot !== lastSlot) {
        const moved = slotToObject[lastSlot];
        const dstBase = removedSlot * WGPU_INSTANCE_STRIDE;
        const srcBase = lastSlot * WGPU_INSTANCE_STRIDE;
        data.copyWithin(dstBase, srcBase, srcBase + WGPU_INSTANCE_STRIDE);
        if (moved) {
          moved.slot = removedSlot;
          slotToObject[removedSlot] = moved;
        }
      }

      slotToObject.pop();
      byId.delete(id);
      activeCount = lastSlot;
      record.slot = -1;
    },
    writeSlotTransform,
    writeSlotColor,
    applyState(id, state) {
      const record = requireObject(id);
      const base = record.slot * WGPU_INSTANCE_STRIDE;

      if (state.position) {
        if (state.position.x !== undefined) data[base] = state.position.x;
        if (state.position.y !== undefined) data[base + 1] = state.position.y;
        if (state.position.z !== undefined) data[base + 2] = state.position.z;
      }
      if (state.meshKind !== undefined) {
        record.meshKind = state.meshKind;
        data[base + 3] = WGPU_MESH_KIND_ID[state.meshKind];
      }
      if (state.rotation) {
        if (state.rotation.x !== undefined) data[base + 4] = state.rotation.x;
        if (state.rotation.y !== undefined) data[base + 5] = state.rotation.y;
        if (state.rotation.z !== undefined) data[base + 6] = state.rotation.z;
      }
      if (state.visible !== undefined) {
        record.visible = state.visible;
        data[base + 7] = state.visible ? 1 : 0;
      }
      if (state.scale) {
        if (state.scale.x !== undefined) data[base + 8] = state.scale.x;
        if (state.scale.y !== undefined) data[base + 9] = state.scale.y;
        if (state.scale.z !== undefined) data[base + 10] = state.scale.z;
      }
      if (state.emissive !== undefined) {
        data[base + 11] = state.emissive;
      }
      if (state.color !== undefined) {
        data[base + 12] = state.color[0];
        data[base + 13] = state.color[1];
        data[base + 14] = state.color[2];
        data[base + 15] = state.color[3];
      }
    },
    clear() {
      byId.clear();
      slotToObject.length = 0;
      activeCount = 0;
    }
  };
}
