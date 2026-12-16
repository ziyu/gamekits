import type { AppHost } from "@gamekits/app-host";
import type { UiRuntime } from "@gamekits/ui-core";
import type { DevToolsRuntime } from "@gamekits/devtools";
import type { ViewportSession } from "@gamekits/ui-kit/contract";
import type { CameraState2D } from "@gamekits/camera-core";
import type { SandboxSnapshot, SandboxTimelineEntry } from "./game";
export type TinyCampInspectorTab = "actor" | "runtime" | "content" | "rules" | "host";
export type TinyCampTimelineFilter = "all" | "input" | "tca" | "gas" | "renderer" | "runtime";

export type TinyCampSelectionCardState = {
  entityId: string;
  label: string;
  role: string;
  leftPercent: number;
  topPercent: number;
  storage: string;
  building: string;
  task: string;
  isFollowed: boolean;
};

export type TinyCampUiState = {
  running: boolean;
  paused: boolean;
  tick: number;
  elapsedMs: number;
  moduleCount: number;
  systemCount: number;
  entityCount: number;
  actorCount: number;
  nodeCount: number;
  inputAction: string;
  inputScope: string;
  camera: CameraState2D;
  selectedEntityId: string | number | undefined;
  selectedActorId: string | undefined;
  followedEntityId: string | number | undefined;
  selectionCleared: boolean;
  selectionCard: TinyCampSelectionCardState | undefined;
  inspectorTab: TinyCampInspectorTab;
  timelineFilter: TinyCampTimelineFilter;
  saveStatus: string;
  saveStoreKind: string;
  saveDiagnostics: string[];
  previewActive: boolean;
  snapshot: SandboxSnapshot;
  recentTimeline: SandboxTimelineEntry[];
  dataDocuments: Array<{ type: string; id: string; tags: string[] }>;
  hostServices: Array<{ id: string; phase: string; depCount: number }>;
  gpuFormat: string;
};

export type TinyCampParityState = {
  tick: number;
  entities: number;
  actors: number;
  selection: string | null;
  camera: "free" | "follow";
  cameraX: number;
  cameraY: number;
  cameraZoom: number;
  nodes: number;
  preview: boolean;
  tab: TinyCampInspectorTab;
  filter: TinyCampTimelineFilter;
  saveStatus: string;
  saveStoreKind: string;
  objectiveProgress: number;
  tcaTraceCount: number;
  gasTraceCount: number;
  timelineCount: number;
  filteredTimelineCount: number;
  workerBodyTints: number[];
};

export type TinyCampViewportHandle = ViewportSession & { readonly uiRuntime: UiRuntime };

export type TinyCampSession = {
  readonly mainViewport: TinyCampViewportHandle;
  readonly previewViewport: TinyCampViewportHandle;
  readonly host: AppHost;
  state(): TinyCampUiState;
  inspect(): TinyCampParityState;
  selectEntity(entityId: string | number, actorId?: string): void;
  clearSelection(): void;
  followEntity(entityId: string | number): void;
  freeCamera(): void;
  resetCamera(): void;
  triggerConfirm(): void;
  setInspectorTab(tab: TinyCampInspectorTab): void;
  setTimelineFilter(filter: TinyCampTimelineFilter): void;
  isPaused(): boolean;
  setPaused(paused: boolean): void;
  save(): Promise<void>;
  load(): Promise<void>;
  listSaves(): Promise<string[]>;
  clickLogicalPoint(x: number, y: number): void;
  advanceFixedTicks(count: number, deltaMs?: number): TinyCampParityState;
  release(): void;
};
export type TinyCampSessionOptions = {
  uiRuntime: UiRuntime;
  devtools: DevToolsRuntime;
  onChange: () => void;
  onFormatChange: (format: string) => void;
};
