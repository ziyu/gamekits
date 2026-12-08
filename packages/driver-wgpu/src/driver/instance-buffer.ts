import { GameError } from "@gamekits/core";
import type { RenderObjectId } from "@gamekits/renderer-core";
import {
  WGPU_BATCH_STRIDE,
  WGPU_BUILTIN_MESH_ID,
  WGPU_INSTANCE_STRIDE,
  WGPU_MESH_KIND_ID,
  type WgpuColorRgba,
  type WgpuMeshBatch,
  type WgpuMeshKind,
  type WgpuNativeObject,
  type WgpuRenderObjectState
} from "./types";

const DEFAULT_INITIAL_CAPACITY = 256;
const DEFAULT_BUCKET_CAPACITY = 64;

export type WgpuInstanceCreateParams = {
  id: RenderObjectId;
  type: string;
  meshId: number;
  assetId?: string | undefined;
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

export type WgpuPackedFrame = {
  buffer: Float32Array;
  instanceCount: number;
  batchData: Uint32Array;
  batchCount: number;
};

export type WgpuInstanceStore = {
  buffer(): Float32Array;
  meshBuffer(meshId: number): Float32Array;
  count(): number;
  meshCount(meshId: number): number;
  capacity(): number;
  batches(): WgpuMeshBatch[];
  packForSubmit(): WgpuPackedFrame;
  has(id: RenderObjectId): boolean;
  get(id: RenderObjectId): WgpuNativeObject | undefined;
  require(id: RenderObjectId): WgpuNativeObject;
  allocate(params: WgpuInstanceCreateParams): WgpuNativeObject;
  remove(id: RenderObjectId): void;
  moveMesh(
    id: RenderObjectId,
    nextMeshId: number,
    nextMeshKind?: WgpuMeshKind,
    nextAssetId?: string
  ): void;
  setPoseSlot(id: RenderObjectId, poseSlot: number | undefined): void;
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
    sz: number,
    meshId?: number
  ): void;
  writeSlotColor(
    slot: number,
    r: number,
    g: number,
    b: number,
    a: number,
    emissive?: number,
    meshId?: number
  ): void;
  applyState(id: RenderObjectId, state: WgpuRenderObjectState): void;
  clear(): void;
};

type MeshBucket = {
  readonly meshId: number;
  capacity: number;
  count: number;
  data: Float32Array;
  slotToObject: WgpuNativeObject[];
};

export function createWgpuInstanceStore(
  rendererId: string,
  initialCapacity = DEFAULT_INITIAL_CAPACITY
): WgpuInstanceStore {
  const defaultCap = Math.max(16, Math.trunc(initialCapacity));
  const buckets = new Map<number, MeshBucket>();
  const byId = new Map<RenderObjectId, WgpuNativeObject>();
  let totalActiveCount = 0;

  // Reused buffers for multi-mesh submission packing (zero steady-state allocations).
  let packedCapacity = defaultCap;
  let packedBuffer = new Float32Array(packedCapacity * WGPU_INSTANCE_STRIDE);
  let batchData = new Uint32Array(16 * WGPU_BATCH_STRIDE);
  const scratchFloats = new Float32Array(WGPU_INSTANCE_STRIDE);

  const createBucket = (meshId: number, cap: number): MeshBucket => {
    const bucket: MeshBucket = {
      meshId,
      capacity: cap,
      count: 0,
      data: new Float32Array(cap * WGPU_INSTANCE_STRIDE),
      slotToObject: []
    };
    buckets.set(meshId, bucket);
    return bucket;
  };

  const builtinBucket = createBucket(WGPU_BUILTIN_MESH_ID, defaultCap);

  const getOrCreateBucket = (meshId: number): MeshBucket => {
    let bucket = buckets.get(meshId);
    if (!bucket) {
      bucket = createBucket(meshId, Math.max(DEFAULT_BUCKET_CAPACITY, defaultCap));
    }
    return bucket;
  };

  const ensureBucketCapacity = (bucket: MeshBucket, needed: number): void => {
    if (needed <= bucket.capacity) {
      return;
    }
    let nextCap = bucket.capacity;
    while (nextCap < needed) {
      nextCap *= 2;
    }
    const nextData = new Float32Array(nextCap * WGPU_INSTANCE_STRIDE);
    nextData.set(bucket.data.subarray(0, bucket.count * WGPU_INSTANCE_STRIDE));
    bucket.data = nextData;
    bucket.capacity = nextCap;
  };

  const ensurePackedCapacity = (needed: number): void => {
    if (needed <= packedCapacity) {
      return;
    }
    let nextCap = packedCapacity;
    while (nextCap < needed) {
      nextCap *= 2;
    }
    packedBuffer = new Float32Array(nextCap * WGPU_INSTANCE_STRIDE);
    packedCapacity = nextCap;
  };

  const ensureBatchCapacity = (batchCount: number): void => {
    const needed = batchCount * WGPU_BATCH_STRIDE;
    if (needed <= batchData.length) {
      return;
    }
    let nextLen = batchData.length;
    while (nextLen < needed) {
      nextLen *= 2;
    }
    batchData = new Uint32Array(nextLen);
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

  const requireBucket = (meshId: number): MeshBucket => {
    const bucket = buckets.get(meshId);
    if (!bucket) {
      throw new GameError("renderer.wgpu.missing_bucket", `Missing mesh bucket: ${meshId}`, {
        rendererId,
        meshId
      });
    }
    return bucket;
  };

  const removeFromBucket = (bucket: MeshBucket, removedSlot: number): void => {
    const lastSlot = bucket.count - 1;
    if (removedSlot !== lastSlot) {
      const moved = bucket.slotToObject[lastSlot];
      const dstBase = removedSlot * WGPU_INSTANCE_STRIDE;
      const srcBase = lastSlot * WGPU_INSTANCE_STRIDE;
      bucket.data.copyWithin(dstBase, srcBase, srcBase + WGPU_INSTANCE_STRIDE);
      if (moved) {
        moved.slot = removedSlot;
        bucket.slotToObject[removedSlot] = moved;
      }
    }
    bucket.slotToObject.pop();
    bucket.count = lastSlot;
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
    sz: number,
    meshId = WGPU_BUILTIN_MESH_ID
  ): void => {
    const bucket = requireBucket(meshId);
    if (slot < 0 || slot >= bucket.count) {
      throw new GameError("renderer.wgpu.invalid_slot", `Invalid instance slot: ${slot}`, {
        rendererId,
        meshId,
        slot,
        activeCount: bucket.count
      });
    }
    const base = slot * WGPU_INSTANCE_STRIDE;
    const data = bucket.data;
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
    emissive?: number,
    meshId = WGPU_BUILTIN_MESH_ID
  ): void => {
    const bucket = requireBucket(meshId);
    if (slot < 0 || slot >= bucket.count) {
      throw new GameError("renderer.wgpu.invalid_slot", `Invalid instance slot: ${slot}`, {
        rendererId,
        meshId,
        slot,
        activeCount: bucket.count
      });
    }
    const base = slot * WGPU_INSTANCE_STRIDE;
    const data = bucket.data;
    if (emissive !== undefined) {
      data[base + 11] = emissive;
    }
    data[base + 12] = r;
    data[base + 13] = g;
    data[base + 14] = b;
    data[base + 15] = a;
  };

  const moveMesh = (
    id: RenderObjectId,
    nextMeshId: number,
    nextMeshKind?: WgpuMeshKind,
    nextAssetId?: string
  ): void => {
    const record = requireObject(id);
    const prevBucket = requireBucket(record.meshId);

    if (record.meshId === nextMeshId) {
      if (nextMeshKind !== undefined) {
        record.meshKind = nextMeshKind;
        prevBucket.data[record.slot * WGPU_INSTANCE_STRIDE + 3] = WGPU_MESH_KIND_ID[nextMeshKind];
      }
      if (nextAssetId !== undefined) {
        record.assetId = nextAssetId;
      }
      return;
    }

    const oldBase = record.slot * WGPU_INSTANCE_STRIDE;
    scratchFloats.set(prevBucket.data.subarray(oldBase, oldBase + WGPU_INSTANCE_STRIDE));
    removeFromBucket(prevBucket, record.slot);

    const nextBucket = getOrCreateBucket(nextMeshId);
    const nextSlot = nextBucket.count;
    ensureBucketCapacity(nextBucket, nextSlot + 1);
    nextBucket.count += 1;

    const newBase = nextSlot * WGPU_INSTANCE_STRIDE;
    nextBucket.data.set(scratchFloats, newBase);
    if (nextMeshKind !== undefined) {
      record.meshKind = nextMeshKind;
      nextBucket.data[newBase + 3] = WGPU_MESH_KIND_ID[nextMeshKind];
    }
    record.meshId = nextMeshId;
    record.slot = nextSlot;
    record.assetId = nextAssetId;
    nextBucket.slotToObject[nextSlot] = record;
  };

  return {
    buffer: () => builtinBucket.data,
    meshBuffer: (meshId) => getOrCreateBucket(meshId).data,
    count: () => totalActiveCount,
    meshCount: (meshId) => buckets.get(meshId)?.count ?? 0,
    capacity: () => builtinBucket.capacity,
    batches() {
      const out: WgpuMeshBatch[] = [];
      let cursor = 0;
      for (const bucket of buckets.values()) {
        if (bucket.count === 0) continue;
        out.push({ meshId: bucket.meshId, start: cursor, count: bucket.count });
        cursor += bucket.count;
      }
      return out;
    },
    packForSubmit() {
      if (totalActiveCount === 0) {
        return {
          buffer: builtinBucket.data,
          instanceCount: 0,
          batchData,
          batchCount: 0
        };
      }

      let nonEmptyCount = 0;
      let singleBucket: MeshBucket | undefined;
      for (const bucket of buckets.values()) {
        if (bucket.count > 0) {
          nonEmptyCount += 1;
          singleBucket = bucket;
        }
      }

      if (nonEmptyCount === 1 && singleBucket) {
        batchData[0] = singleBucket.meshId;
        batchData[1] = 0;
        batchData[2] = singleBucket.count;
        return {
          buffer: singleBucket.data,
          instanceCount: singleBucket.count,
          batchData,
          batchCount: 1
        };
      }

      ensurePackedCapacity(totalActiveCount);
      ensureBatchCapacity(nonEmptyCount);
      let cursor = 0;
      let batchIdx = 0;
      for (const bucket of buckets.values()) {
        if (bucket.count === 0) continue;
        packedBuffer.set(
          bucket.data.subarray(0, bucket.count * WGPU_INSTANCE_STRIDE),
          cursor * WGPU_INSTANCE_STRIDE
        );
        const bOff = batchIdx * WGPU_BATCH_STRIDE;
        batchData[bOff] = bucket.meshId;
        batchData[bOff + 1] = cursor;
        batchData[bOff + 2] = bucket.count;
        cursor += bucket.count;
        batchIdx += 1;
      }

      return {
        buffer: packedBuffer,
        instanceCount: totalActiveCount,
        batchData,
        batchCount: batchIdx
      };
    },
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

      const bucket = getOrCreateBucket(params.meshId);
      const slot = bucket.count;
      ensureBucketCapacity(bucket, slot + 1);
      bucket.count += 1;
      totalActiveCount += 1;

      const record: WgpuNativeObject = {
        id: params.id,
        type: params.type,
        slot,
        meshId: params.meshId,
        ...(params.assetId === undefined ? {} : { assetId: params.assetId }),
        meshKind: params.meshKind,
        visible: params.visible
      };
      byId.set(params.id, record);
      bucket.slotToObject[slot] = record;

      const base = slot * WGPU_INSTANCE_STRIDE;
      const data = bucket.data;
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
      const bucket = requireBucket(record.meshId);
      removeFromBucket(bucket, record.slot);
      byId.delete(id);
      totalActiveCount -= 1;
      record.slot = -1;
    },
    moveMesh,
    setPoseSlot(id, poseSlot) {
      const record = requireObject(id);
      record.poseSlot = poseSlot;
      const bucket = requireBucket(record.meshId);
      const base = record.slot * WGPU_INSTANCE_STRIDE;
      bucket.data[base + 7] = !record.visible ? 0 : poseSlot !== undefined ? 2 + poseSlot : 1;
    },
    writeSlotTransform,
    writeSlotColor,
    applyState(id, state) {
      const record = requireObject(id);
      if (state.meshId !== undefined && state.meshId !== record.meshId) {
        moveMesh(id, state.meshId, state.meshKind, state.assetId);
      }
      const bucket = requireBucket(record.meshId);
      const data = bucket.data;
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
        data[base + 7] = !state.visible
          ? 0
          : record.poseSlot !== undefined
            ? 2 + record.poseSlot
            : 1;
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
      for (const bucket of buckets.values()) {
        bucket.slotToObject.length = 0;
        bucket.count = 0;
      }
      totalActiveCount = 0;
    }
  };
}
