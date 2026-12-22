import type { AppHost } from "@gamekits/app-host";
import type { UiRuntime } from "@gamekits/ui-core";
import type { DevToolsRuntime } from "@gamekits/devtools";
import type { ViewportSession } from "@gamekits/ui-kit/contract";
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

export type CharacterControllerLabViewportHandle = ViewportSession & {
  readonly uiRuntime: UiRuntime;
};

export type CharacterControllerLabSession = {
  readonly viewport: CharacterControllerLabViewportHandle;
  readonly host: AppHost;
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
};
export type CharacterSessionOptions = {
  uiRuntime: UiRuntime;
  devtools: DevToolsRuntime;
  onChange: () => void;
  onFormatChange: (format: string) => void;
};
