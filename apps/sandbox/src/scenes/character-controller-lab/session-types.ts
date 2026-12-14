import type { AppHost } from "@gamekits/app-host";
import type { UiRuntime } from "@gamekits/ui-core";
import type { DevToolsRuntime } from "@gamekits/devtools";
import type { NshWgpuViewportApi, WgpuRendererStatus } from "@gamekits/driver-wgpu";
import type { NshInputSource } from "@gamekits/nsh-ui/input";
import type {
  CharacterControllerLabCameraPose,
  CharacterControllerLabCameraInput
} from "./camera-math";
import type { CharacterControllerLabStationId } from "./course";
export type CharacterControllerLabUiState = {
  loading: boolean;
  loadingDetail: string;
  physicsImpl: string;
  paused: boolean;
  tick: number;
  mode: string;
  grounded: boolean;
  groundLabel: string;
  speedMs: number;
  queryCount: number;
  slopeLabel: string;
  facingDeg: number;
  timers: {
    coyoteMs: number;
    jumpBufferMs: number;
    diveMs: number;
    recoveryMs: number;
    staggerMs: number;
  };
  cameraPose: CharacterControllerLabCameraPose;
  contactsCount: number;
  courseCount: number;
  activeStation: CharacterControllerLabStationId;
  inputScope: string;
  gpuFormat: string;
  labels: readonly {
    id: string;
    text: string;
    color: string;
    left: number;
    top: number;
    width: number;
    size: number;
  }[];
  stateSignature: string;
  diagnosticsJson: string;
  traceLines: Array<{
    tick: number;
    code: string;
    label: string;
  }>;
};

export type CharacterControllerLabParityState = {
  tick: number;
  mode: string;
  grounded: boolean;
  groundBodyId: string | null;
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  speedMs: number;
  facingYaw: number;
  queryCount: number;
  slopeDeg: number | null;
  timers: {
    coyoteMs: number;
    jumpBufferMs: number;
    diveMs: number;
    recoveryMs: number;
    staggerMs: number;
  };
  contacts: number;
  courseCount: number;
  stateSignature: string;
  camera: {
    yaw: number;
    pitch: number;
    distance: number;
    renderedDistance: number;
    occluded: boolean;
    eye: readonly [number, number, number];
    target: readonly [number, number, number];
  };
  physicsImpl: string;
  traceCount: number;
};

export type CharacterControllerLabViewportHandle = {
  readonly host: AppHost;
  readonly uiRuntime: UiRuntime;
  readonly inputSink: NshInputSource["sink"];
  readonly logicalSize: { width: number; height: number };
  open(): number;
  present(slot: number): void;
  close(slot: number): void;
  focus(scope: "none" | "game"): void;
  key(key: string, down: boolean): void;
  pick(x: number, y: number): void;
  resize(width: number, height: number): void;
  subscribeStatus(slot: number, listener: (status: WgpuRendererStatus) => void): () => void;
};

export type CharacterControllerLabSession = {
  readonly viewport: CharacterControllerLabViewportHandle;
  readonly host: AppHost;
  ready(): Promise<void>;
  state(): CharacterControllerLabUiState;
  inspect(): CharacterControllerLabParityState;
  isPaused(): boolean;
  setPaused(paused: boolean): void;
  singleStep(): void;
  queueStagger(durationMs?: number): void;
  applyExternalImpulse(): void;
  moveToStation(stationId: CharacterControllerLabStationId): void;
  reset(): void;
  applyCameraInput(input: Readonly<CharacterControllerLabCameraInput>): void;
  setKeys(keys: {
    forward?: boolean;
    backward?: boolean;
    left?: boolean;
    right?: boolean;
    jump?: boolean;
    dive?: boolean;
  }): void;
  advanceFixedTicks(count: number): CharacterControllerLabParityState;
  dispose(): Promise<void>;
};
export type CharacterSessionOptions = {
  viewportApi: NshWgpuViewportApi & { liveCount(): number };
  subscribeStatus: (slot: number, listener: (status: WgpuRendererStatus) => void) => () => void;
  uiRuntime: UiRuntime;
  devtools: DevToolsRuntime;
  generation: number;
  onChange: () => void;
  onLifecycleEvent: (kind: "boot" | "start" | "stop" | "dispose", detail: string) => void;
  onFrameSample: (deltaMs: number) => void;
  onFormatChange: (format: string) => void;
};
