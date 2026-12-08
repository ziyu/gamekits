import type { AnimationPlaybackAdapter } from "@gamekits/animator-core/playback";
import type { AssetLoaderAdapter } from "@gamekits/asset";
import type { CameraAdapter3D, CameraState3D } from "@gamekits/camera-core";
import type { DriverAdapterMap, GameDriver } from "@gamekits/driver-core";
import type { InputSourceAdapter, NormalizedInputEvent } from "@gamekits/input-core";
import type { RenderObjectId, RendererAdapter, RendererBootContext } from "@gamekits/renderer-core";
import type { SaveStore } from "@gamekits/save";
import type { WgpuAudioBackend } from "./audio-backend";

/**
 * Packed per-instance Float32Array layout (16 floats = 64 bytes, 16-byte GPU aligned):
 *  [0..2]  position (x, y, z)
 *  [3]     meshKind (0 = cube, 1 = pillar, 2 = plane, 3 = custom glTF mesh)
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
 *  [0] meshId (0 = builtin cube/pillar/plane geometry, >= 1 = registered glTF/GLB mesh)
 *  [1] firstInstance (start index in packed instance buffer)
 *  [2] instanceCount (contiguous count for instanced draw)
 */
export const WGPU_BATCH_STRIDE = 3;

export const WGPU_BUILTIN_MESH_ID = 0;

export type WgpuMeshKind = "cube" | "pillar" | "plane" | "mesh";

export const WGPU_MESH_KIND_ID: Record<WgpuMeshKind, number> = {
  cube: 0,
  pillar: 1,
  plane: 2,
  mesh: 3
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
  audioMode?: string;
  saveDir?: string;
};

export type WgpuMeshRegistration = {
  meshId: number;
  vertexCount: number;
  indexCount: number;
  hasTexture?: boolean;
  jointCount?: number;
  clipNames?: string[];
};

export type WgpuAnimationPoseLayerCommand = {
  clipName: string;
  timeSec: number;
  weight: number;
  mode: "replace" | "additive";
};

export type WgpuAnimationPoseCommand = {
  poseSlot: number;
  meshId: number;
  layers: WgpuAnimationPoseLayerCommand[];
};

export type WgpuAudioEventRecord = {
  type: "ended";
  instanceId: string;
  reason: string;
};

export type WgpuAudioStats = {
  mode: string;
  unlocked: boolean;
  suspended: boolean;
  activeVoices: number;
  eventsStarted: number;
  sfxStarted: number;
  musicStarted: number;
  completedEvents: number;
  peakLevel: number;
};

export type WgpuNativeSaveSlotEntry = {
  slotId: string;
  metadataJson: string;
  bytes: number;
};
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
  animatorState?: "idle" | "walk";
  footstepMarkers?: number;
  audioMode?: string;
  audioSfxCount?: number;
  audioBgmEnabled?: boolean;
  audioMuted?: boolean;
  audioVolume?: number;
  saveStatus?: string;
};

export type WgpuUiAction =
  | { type: "ui.set_entity_count"; count: number }
  | { type: "ui.toggle_pause" }
  | { type: "ui.set_model_mode"; mode: WgpuModelMode }
  | { type: "ui.set_material_preset"; preset: WgpuMaterialPreset }
  | { type: "ui.reset_camera" }
  | { type: "ui.toggle_hud" }
  | { type: "ui.set_animator_state"; state: "idle" | "walk" }
  | { type: "ui.trigger_animator_action" }
  | { type: "ui.toggle_bgm" }
  | { type: "ui.toggle_mute" }
  | { type: "ui.set_audio_volume"; volume: number }
  | { type: "ui.save_game"; slotId?: string }
  | { type: "ui.load_game"; slotId?: string };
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
  submitAnimationPoses?(posesJson: string): void;
  loadMesh?(assetId: string, sourcePath: string): WgpuMeshRegistration;
  loadMeshBytes?(assetId: string, bytes: Uint8Array): WgpuMeshRegistration;
  unloadMesh?(meshId: number): void;
  getHostInfo?(): WgpuHostInfo;
  submitUiSnapshot?(snapshotJson: string): void;
  pollUiActions?(): WgpuUiAction[];
  setMaterialPreset?(preset: WgpuMaterialPreset): void;
  setTitle?(title: string): void;
  pollInputEvents?(): WgpuNativeInputEvent[];
  onInputEvent?(listener: (event: WgpuNativeInputEvent) => void): () => void;
  audioCommand?(commandJson: string): boolean;
  pollAudioEvents?(): WgpuAudioEventRecord[];
  getAudioStats?(): WgpuAudioStats;
  saveList?(): WgpuNativeSaveSlotEntry[];
  saveRead?(slotId: string): Uint8Array | null;
  saveWrite?(slotId: string, data: Uint8Array, metadataJson: string): void;
  saveDelete?(slotId: string): boolean;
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
  setObjectPoseSlot(objectId: RenderObjectId, poseSlot: number | undefined): void;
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
  animation: AnimationPlaybackAdapter;
  audioBackend: WgpuAudioBackend;
  saveStore: SaveStore;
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
