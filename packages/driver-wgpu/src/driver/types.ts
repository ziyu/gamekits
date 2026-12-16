import type { AssetLoaderAdapter } from "@gamekits/asset";
import type { CameraAdapter3D, CameraState3D } from "@gamekits/camera-core";
import type { DriverAdapterMap, GameDriver } from "@gamekits/driver-core";
import type { InputSourceAdapter, NormalizedInputEvent } from "@gamekits/input-core";
import type { RenderObjectId, RendererAdapter, RendererBootContext } from "@gamekits/renderer-core";

/**
 * Packed per-instance Float32Array layout (16 floats = 64 bytes, 16-byte GPU aligned):
 *  [0..2]  position (x, y, z)
 *  [3]     meshKind (0 = cube, 1 = pillar, 2 = plane, 3 = glTF, 4 = sphere, 5 = capsule)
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

/**
 * Packed per-mesh batch Uint32Array layout (3 u32s per draw batch):
 *  [0] meshId (0 = cube-based primitive, 0xffffffff = rounded primitive, others = glTF)
 *  [1] firstInstance (start index in packed instance buffer)
 *  [2] instanceCount (contiguous count for instanced draw)
 */
export const WGPU_BATCH_STRIDE = 3;

export const WGPU_BUILTIN_MESH_ID = 0;
export const WGPU_ROUNDED_MESH_ID = 0xffffffff;

export type WgpuMeshKind = "cube" | "pillar" | "plane" | "mesh" | "sphere" | "capsule";

export const WGPU_MESH_KIND_ID: Record<WgpuMeshKind, number> = {
  cube: 0,
  pillar: 1,
  plane: 2,
  mesh: 3,
  sphere: 4,
  capsule: 5
};

export type WgpuColorRgba = readonly [number, number, number, number];

export type WgpuMaterialPreset = "metallic" | "matte" | "neon";

export type WgpuModelMode = "glb-pbr" | "cube-classic";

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

export type WgpuHostInfo = {
  jsEngine: string;
  gpuBackend: string;
  assetsDir?: string;
};

export type WgpuMeshRegistration = {
  meshId: number;
  vertexCount: number;
  indexCount: number;
  hasTexture?: boolean;
  hasSkin?: boolean;
  animationClips?: string[];
};

export type WgpuTextureRegistration = {
  assetId: string;
  width: number;
  height: number;
};

export type WgpuSceneLighting = {
  clear: readonly [number, number, number, number];
  keyDirection: readonly [number, number, number, number];
  fillDirection: readonly [number, number, number, number];
  keyColor: readonly [number, number, number, number];
  fillColor: readonly [number, number, number, number];
  sky: readonly [number, number, number, number];
  ground: readonly [number, number, number, number];
  fog: readonly [number, number, number, number];
  fogRange: readonly [number, number, number, number];
};

export type WgpuAnimationPoseLayerCommand = {
  clipName: string;
  timeSec: number;
  weight?: number;
  mode?: "replace" | "additive";
};

export type WgpuAnimationPoseCommand = {
  poseSlot: number;
  meshId: number;
  layers: WgpuAnimationPoseLayerCommand[];
};

export type WgpuViewport2D = {
  logicalWidth: number;
  logicalHeight: number;
  cameraX: number;
  cameraY: number;
  zoom: number;
  backgroundColor: WgpuColorRgba;
};

export type WgpuDraw2DCommand =
  | {
      op: "rect";
      x: number;
      y: number;
      w: number;
      h: number;
      fill?: WgpuColorRgba;
      stroke?: WgpuColorRgba;
      strokeWidth?: number;
      rounding?: number;
      rotation?: number;
    }
  | {
      op: "circle";
      x: number;
      y: number;
      radius: number;
      fill?: WgpuColorRgba;
      stroke?: WgpuColorRgba;
      strokeWidth?: number;
    }
  | {
      op: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: WgpuColorRgba;
      width?: number;
      dashed?: boolean;
    }
  | {
      op: "polygon";
      points: ReadonlyArray<readonly [number, number]>;
      fill?: WgpuColorRgba;
      stroke?: WgpuColorRgba;
      strokeWidth?: number;
      closed?: boolean;
    }
  | {
      op: "arc";
      x: number;
      y: number;
      radius: number;
      startAngle: number;
      endAngle: number;
      color: WgpuColorRgba;
      width?: number;
    }
  | {
      op: "progress_bar";
      x: number;
      y: number;
      w: number;
      h: number;
      progress: number;
      bgColor: WgpuColorRgba;
      fillColor: WgpuColorRgba;
      borderColor?: WgpuColorRgba;
    }
  | {
      op: "text";
      x: number;
      y: number;
      text: string;
      color: WgpuColorRgba;
      size?: number;
      align?: "left" | "center" | "right";
      bold?: boolean;
      bgColor?: WgpuColorRgba;
    }
  | {
      op: "sprite";
      assetId: string;
      uv?: readonly [number, number, number, number];
      x: number;
      y: number;
      w: number;
      h: number;
      tint?: WgpuColorRgba;
      rotation?: number;
    };

export type WgpuDrawList2D = {
  viewport: WgpuViewport2D;
  commands: readonly WgpuDraw2DCommand[];
};

export type WgpuFrameStats = {
  format?: string;
  width?: number;
  height?: number;
  drawCalls3d?: number;
  drawCalls2d?: number;
  triangles3d?: number;
  triangles2d?: number;
  loadedMeshes?: number;
  loadedTextures?: number;
  frameCount?: number;
};

export type WgpuRendererStatus =
  | { state: "ready"; backend: string; format?: string }
  | { state: "unavailable"; backend: "none"; reason: string };

export type WgpuMeshBatch = {
  meshId: number;
  start: number;
  count: number;
};

export type WgpuUiMetrics = {
  fps: number;
  jsTickMs: number;
  syncMs: number;
  gpuMs: number;
  totalMs: number;
  drawCalls: number;
  triangles: number;
};

/**
 * Narrow declarative UI snapshot pushed from TS (@gamekits/ui-core) to the native host.
 * Never leaks egui or widget implementation types into GameKits TS code.
 */
export type WgpuUiPanelSnapshot = {
  id: string;
  title: string;
  visible: boolean;
  focused: boolean;
  engineName: string;
  gpuBackend: string;
  entityCount: number;
  entityPresets: readonly number[];
  paused: boolean;
  modelMode: WgpuModelMode;
  materialPreset: WgpuMaterialPreset;
  loadedMeshes: readonly string[];
  metrics: WgpuUiMetrics;
  focusScope: string;
  lastAction?: string;
};

export type WgpuUiAction =
  | { type: "ui.set_entity_count"; count: number }
  | { type: "ui.toggle_pause" }
  | { type: "ui.set_model_mode"; mode: WgpuModelMode }
  | { type: "ui.set_material_preset"; preset: WgpuMaterialPreset }
  | { type: "ui.reset_camera" }
  | { type: "ui.toggle_hud" };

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
 * High-frequency per-frame sync passes pre-allocated TypedArrays once per frame.
 */
export type WgpuNativeHostBridge = {
  init(config: WgpuNativeInitConfig): WgpuSurfaceHandle;
  resize(width: number, height: number): void;
  submitFrame(
    cameraData: Float32Array,
    instanceData: Float32Array,
    instanceCount: number,
    batchData?: Uint32Array,
    batchCount?: number
  ): void;
  loadMesh?(assetId: string, sourcePath: string): WgpuMeshRegistration;
  loadMeshBytes?(assetId: string, bytes: Uint8Array): WgpuMeshRegistration;
  unloadMesh?(meshId: number): void;
  loadTextureBytes?(
    assetId: string,
    bytes: Uint8Array,
    options?: { mimeType?: string; width?: number; height?: number }
  ): WgpuTextureRegistration;
  unloadTexture?(assetId: string): void;
  submitDrawList2d?(drawList: WgpuDrawList2D | undefined): void;
  submitAnimationPoses?(poses: readonly WgpuAnimationPoseCommand[]): void;
  setLighting?(lighting: WgpuSceneLighting | undefined): void;
  getFrameStats?(): WgpuFrameStats | undefined;
  getHostInfo?(): WgpuHostInfo;
  submitUiSnapshot?(snapshotJson: string): void;
  pollUiActions?(): WgpuUiAction[];
  setMaterialPreset?(preset: WgpuMaterialPreset): void;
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
  meshId?: number;
  assetId?: string;
  poseSlot?: number | undefined;
};

export type WgpuNativeObject = {
  readonly id: RenderObjectId;
  readonly type: string;
  slot: number;
  meshId: number;
  assetId?: string | undefined;
  meshKind: WgpuMeshKind;
  visible: boolean;
  poseSlot?: number | undefined;
};

export type WgpuRendererNative = {
  readonly surface: WgpuSurfaceHandle;
  readonly instanceStride: number;
  readonly cameraStride: number;
  instanceBuffer(): Float32Array;
  meshInstanceBuffer(meshId: number): Float32Array;
  instanceCount(): number;
  meshInstanceCount(meshId: number): number;
  meshBatches(): readonly WgpuMeshBatch[];
  cameraBuffer(): Float32Array;
  getSlot(objectId: RenderObjectId): number;
  object(objectId: RenderObjectId): WgpuNativeObject;
  resolveMeshId(assetId: string): number | undefined;
  loadedMeshAssetIds(): string[];
  setObjectMesh(
    objectId: RenderObjectId,
    target: { meshId?: number; assetId?: string; meshKind?: WgpuMeshKind }
  ): void;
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
  writeMeshSlotTransform(
    meshId: number,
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
  writeMeshSlotColor(
    meshId: number,
    slot: number,
    r: number,
    g: number,
    b: number,
    a: number,
    emissive?: number
  ): void;
  applyObjectState(objectId: RenderObjectId, state: WgpuRenderObjectState): void;
  markDirty(): void;
  batch<T>(callback: () => T): T;
  flush(): void;
  setTitle(title: string): void;
  submitUiSnapshot(snapshot: WgpuUiPanelSnapshot): void;
  pollUiActions(): WgpuUiAction[];
  setMaterialPreset(preset: WgpuMaterialPreset): void;
  setLighting(lighting: WgpuSceneLighting | undefined): void;
  submitDrawList2d(drawList: WgpuDrawList2D | undefined): void;
  submitAnimationPoses(poses: readonly WgpuAnimationPoseCommand[]): void;
  loadTextureBytes(
    assetId: string,
    bytes: Uint8Array,
    options?: { mimeType?: string; width?: number; height?: number }
  ): WgpuTextureRegistration | undefined;
  unloadTexture(assetId: string): void;
  frameStats(): WgpuFrameStats | undefined;
  hostInfo(): WgpuHostInfo | undefined;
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
  assetLoader: AssetLoaderAdapter;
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
