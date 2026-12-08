import type { CameraAdapter3D, CameraState3D } from "@gamekits/camera-core";
import type { DriverAdapterMap, GameDriver } from "@gamekits/driver-core";
import type { InputSourceAdapter, NormalizedInputEvent } from "@gamekits/input-core";
import type { RenderObjectId, RendererAdapter, RendererBootContext } from "@gamekits/renderer-core";

/**
 * Packed per-instance Float32Array layout (16 floats = 64 bytes, 16-byte GPU aligned):
 *  [0..2]  position (x, y, z)
 *  [3]     meshKind (0 = cube, 1 = pillar, 2 = plane)
 *  [4..6]  rotation Euler XYZ (radians)
 *  [7]     visible (1.0 = visible, 0.0 = hidden)
 *  [8..10] scale (x, y, z)
 *  [11]    emissive (0.0..1.0+)
 *  [12..15] color RGBA (0.0..1.0)
 */
export const WGPU_INSTANCE_STRIDE = 16;

/**
 * Packed camera Float32Array layout (16 floats = 64 bytes):
 *  [0..2]  position (x, y, z)
 *  [3]     zoom
 *  [4..6]  target (x, y, z)
 *  [7]     aspect (width / height)
 *  [8..10] up (x, y, z)
 *  [11]    projectionKind (0 = perspective, 1 = orthographic)
 *  [12]    fovRadians (perspective) | orthoHeight (orthographic)
 *  [13]    near
 *  [14]    far
 *  [15]    viewportWidth
 */
export const WGPU_CAMERA_STRIDE = 16;

export type WgpuMeshKind = "cube" | "pillar" | "plane";

export const WGPU_MESH_KIND_ID: Record<WgpuMeshKind, number> = {
  cube: 0,
  pillar: 1,
  plane: 2
};

export type WgpuColorRgba = readonly [number, number, number, number];

export type WgpuSurfaceHandle = {
  readonly kind: "wgpu-surface";
  readonly surfaceId: number;
  readonly backend: string;
  width: number;
  height: number;
};

export type WgpuNativeInitConfig = {
  width: number;
  height: number;
  clearColor: WgpuColorRgba;
};

export type WgpuNativeInputKind =
  | "key_down"
  | "key_up"
  | "pointer_down"
  | "pointer_up"
  | "pointer_move"
  | "wheel";

export type WgpuNativeInputModifiers = {
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  meta?: boolean;
};

export type WgpuNativeInputEvent = {
  kind: WgpuNativeInputKind;
  code?: string;
  button?: number;
  x?: number;
  y?: number;
  dx?: number;
  dy?: number;
  wheelDelta?: number;
  modifiers?: WgpuNativeInputModifiers;
  timestamp?: number;
};

/**
 * Narrow JS <-> Rust native host boundary.
 * High-frequency per-frame sync passes pre-allocated Float32Arrays once per frame.
 */
export type WgpuNativeHostBridge = {
  init(config: WgpuNativeInitConfig): WgpuSurfaceHandle;
  resize(width: number, height: number): void;
  submitFrame(cameraData: Float32Array, instanceData: Float32Array, instanceCount: number): void;
  setTitle?(title: string): void;
  pollInputEvents?(): WgpuNativeInputEvent[];
  onInputEvent?(listener: (event: WgpuNativeInputEvent) => void): () => void;
  dispose?(): void;
};

export type WgpuRenderObjectState = {
  position?: { x?: number; y?: number; z?: number };
  rotation?: { x?: number; y?: number; z?: number };
  scale?: { x?: number; y?: number; z?: number };
  color?: WgpuColorRgba;
  emissive?: number;
  visible?: boolean;
  meshKind?: WgpuMeshKind;
};

export type WgpuNativeObject = {
  readonly id: RenderObjectId;
  readonly type: string;
  slot: number;
  meshKind: WgpuMeshKind;
  visible: boolean;
};

export type WgpuRendererNative = {
  readonly surface: WgpuSurfaceHandle;
  readonly instanceStride: number;
  readonly cameraStride: number;
  instanceBuffer(): Float32Array;
  instanceCount(): number;
  cameraBuffer(): Float32Array;
  getSlot(objectId: RenderObjectId): number;
  object(objectId: RenderObjectId): WgpuNativeObject;
  writeInstance(
    objectId: RenderObjectId,
    px: number,
    py: number,
    pz: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number,
    r?: number,
    g?: number,
    b?: number,
    a?: number
  ): void;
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
  applyObjectState(objectId: RenderObjectId, state: WgpuRenderObjectState): void;
  markDirty(): void;
  batch<T>(callback: () => T): T;
  flush(): void;
  setTitle(title: string): void;
};

export type WgpuRendererAdapter = RendererAdapter<
  WgpuRendererNative,
  WgpuNativeObject,
  WgpuSurfaceHandle
>;

export type WgpuInputSourceOptions = {
  onInput: (event: NormalizedInputEvent) => void;
  source?: string | undefined;
  clock?: (() => number) | undefined;
};

export type WgpuDriverAdapters = DriverAdapterMap & {
  renderer: WgpuRendererAdapter;
  camera3D: CameraAdapter3D;
  createInputSource(options: WgpuInputSourceOptions): InputSourceAdapter;
};

export type WgpuDriverOptions = {
  id?: string;
  bridge?: WgpuNativeHostBridge;
  clearColor?: WgpuColorRgba;
  initialCapacity?: number;
  renderMode?: "immediate" | "manual";
  initialCamera?: Partial<CameraState3D>;
};

export type WgpuGameDriver = GameDriver<WgpuDriverAdapters> & {
  boot(ctx: RendererBootContext<WgpuSurfaceHandle>): Promise<void>;
};
