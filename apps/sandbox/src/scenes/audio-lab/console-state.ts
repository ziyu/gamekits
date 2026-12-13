import type {
  AudioBusId,
  AudioDiagnosticEntry,
  GameAudioEvent,
  GameAudioSnapshot
} from "@gamekits/audio-core";
import { AUDIO_LAB_MUSIC_PROGRAMS, type AudioLabMusicId } from "./audio-catalog";
import type { AudioLabSpatialPoint } from "./spatial-calibration";

export type AudioLabMixMode = "flat" | "music" | "sfx";

export type AudioLabActions = {
  unlock(): void;
  toggleOutput(): void;
  selectMusic(trackId: AudioLabMusicId, fadeMs: number): void;
  pauseMusic(): void;
  resumeMusic(): void;
  stopMusic(): void;
  setMusicIntensity(value: number): void;
  playWeapon(): void;
  playWeaponBurst(): void;
  playLayeredImpact(): void;
  playUiClick(delayMs?: number): void;
  playDedupePair(): void;
  playDialogue(line: "scout" | "operator"): void;
  enqueueDialogue(line: "scout" | "operator"): void;
  skipDialogue(): void;
  setBusVolume(busId: AudioBusId, volume: number): void;
  toggleBusMute(busId: AudioBusId): void;
  setMixMode(mode: AudioLabMixMode): void;
  toggleStereoPanLoop(): void;
  setStereoPan(value: number): void;
  toggleAutoPan(): void;
  toggleDistanceLoop(): void;
  setDistance(value: number): void;
  toggleSpatialFieldLoop(): void;
  setSpatialFieldListener(point: AudioLabSpatialPoint): void;
  setSpatialFieldEmitter(point: AudioLabSpatialPoint): void;
  resetSpatialField(): void;
};

export type AudioLabUiState = {
  hostPhase: string;
  assetLoaded: number;
  assetTotal: number;
  snapshot?: GameAudioSnapshot | undefined;
  diagnostics: AudioDiagnosticEntry[];
  events: GameAudioEvent[];
  notice: string;
  mixMode: AudioLabMixMode;
  autoPan: boolean;
  stereoPan: number;
  distanceMeters: number;
  fieldListener: AudioLabSpatialPoint;
  fieldEmitter: AudioLabSpatialPoint;
};

export type AudioLabUiStore = {
  subscribe(listener: () => void): () => void;
  getSnapshot(): AudioLabUiState;
  patch(patch: Partial<AudioLabUiState>): void;
  pushEvent(event: GameAudioEvent): void;
};

export type AudioLabConsoleSink = {
  update(
    input: Pick<
      AudioLabUiState,
      | "hostPhase"
      | "assetLoaded"
      | "assetTotal"
      | "snapshot"
      | "diagnostics"
      | "stereoPan"
      | "distanceMeters"
      | "fieldListener"
      | "fieldEmitter"
    >
  ): void;
  pushEvent(event: GameAudioEvent): void;
  setNotice(notice: string): void;
  setMixMode(mode: AudioLabMixMode): void;
  setAutoPan(enabled: boolean): void;
};

export function createAudioLabUiStore(): AudioLabUiStore {
  let state: AudioLabUiState = {
    hostPhase: "registered",
    assetLoaded: 0,
    assetTotal: 0,
    diagnostics: [],
    events: [],
    notice: "Booting the shared audio runtime…",
    mixMode: "flat",
    autoPan: false,
    stereoPan: 0,
    distanceMeters: 6,
    fieldListener: { x: 0, y: 0 },
    fieldEmitter: { x: -6, y: 6 }
  };
  const listeners = new Set<() => void>();
  const publish = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => state,
    patch(patch) {
      state = { ...state, ...patch };
      publish();
    },
    pushEvent(event) {
      state = { ...state, events: [{ ...event }, ...state.events].slice(0, 24) };
      publish();
    }
  };
}

export function shortTrackName(trackId: string | undefined): string {
  if (!trackId) {
    return "No program loaded";
  }
  return (
    AUDIO_LAB_MUSIC_PROGRAMS.find((program) => program.id === trackId)?.label ?? "Unknown program"
  );
}

export function speakerName(speakerId: string | undefined): string {
  if (speakerId === "speaker.scout") {
    return "Scout / channel 04";
  }
  if (speakerId === "speaker.operator") {
    return "Operator / priority 10";
  }
  return "No active speaker";
}

export function subtitleFor(subtitleKey: string | undefined): string {
  if (subtitleKey === "audio-lab.scout.check-in") {
    return "[Radio synthesis] Scout checking the perimeter.";
  }
  if (subtitleKey === "audio-lab.operator-response") {
    return "[Radio synthesis] Operator confirms the signal.";
  }
  return subtitleKey ?? "Audio line playing";
}

export function diagnosticDetail(entry: AudioDiagnosticEntry): string {
  const values = Object.values(entry.payload);
  return values.length === 0 ? "core" : values.slice(0, 2).map(String).join(" · ");
}
