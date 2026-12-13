import type { GameAudio, PlaybackHandle, SfxPlayResult } from "@gamekits/audio-core";
import type { AppHost } from "@gamekits/app-host";
import type { AssetManager } from "@gamekits/asset";
import { AUDIO_LAB_IDS, AUDIO_LAB_MUSIC_PROGRAMS } from "./audio-catalog";
import {
  AUDIO_LAB_DISTANCE_EMITTER_ID,
  AUDIO_LAB_DISTANCE_OWNER_ID,
  AUDIO_LAB_DISTANCE_SPATIAL,
  AUDIO_LAB_FIELD_EMITTER_ID,
  AUDIO_LAB_FIELD_OWNER_ID,
  AUDIO_LAB_PAN_OWNER_ID,
  audioLabDistanceGain,
  audioLabSpatialMetrics,
  clampAudioLabSpatialPoint,
  type AudioLabSpatialPoint
} from "./spatial-calibration";
import type { AudioLabActions, AudioLabConsoleSink, AudioLabMixMode } from "./console-state";

const AUDIO_LAB_LISTENER_ID = "audio-lab.listener";
const DEFAULT_DISTANCE_METERS = 6;
const DEFAULT_FIELD_LISTENER = { x: 0, y: 0 } as const satisfies AudioLabSpatialPoint;
const DEFAULT_FIELD_EMITTER = { x: -6, y: 6 } as const satisfies AudioLabSpatialPoint;

export type AudioLabConnection = {
  audio: GameAudio;
  host: AppHost;
  assets: AssetManager | undefined;
  ui: AudioLabConsoleSink;
  dispose?(): void | Promise<void>;
};

export type AudioLabConsoleSession = {
  actions: AudioLabActions;
  tick(delta: number, now: number): void;
  dispose(): Promise<void>;
};

export async function openAudioLabConsole(
  connect: (actions: AudioLabActions) => AudioLabConnection
): Promise<AudioLabConsoleSession> {
  let panLoop: PlaybackHandle | undefined;
  let distanceLoop: PlaybackHandle | undefined;
  let fieldLoop: PlaybackHandle | undefined;
  let activeMixSnapshot: string | undefined;
  let autoPan = false;
  let stereoPan = 0;
  let distanceMeters = DEFAULT_DISTANCE_METERS;
  let fieldListener: AudioLabSpatialPoint = DEFAULT_FIELD_LISTENER;
  let fieldEmitter: AudioLabSpatialPoint = DEFAULT_FIELD_EMITTER;
  let dedupeSequence = 0;
  let disposed = false;
  let time = 0;
  let lastUiUpdate = -Infinity;
  const pendingTimers = new Set<{ at: number; action: () => void }>();

  const actions: AudioLabActions = {
    unlock() {
      runUnlocked("Audio device unlocked", () => undefined);
    },
    toggleOutput() {
      const instance = audio;
      if (instance.snapshot().output === "suspended") {
        instance.resume();
        ui.setNotice("Backend output resumed; manually paused instances stay paused.");
      } else {
        instance.suspend();
        ui.setNotice("Backend output suspended without disposing logical instances.");
      }
    },
    selectMusic(trackId, fadeMs) {
      const instance = audio;
      const state = instance.music.getState();
      const target = musicProgramName(trackId);
      if (state.status !== "stopped" && state.trackId === trackId) {
        ui.setNotice(`${target} is already the current program.`);
        return;
      }
      const durationMs = Math.max(0, Math.round(fadeMs));
      const current = musicProgramName(state.trackId);
      const notice =
        state.status === "stopped"
          ? `${target} fade-in scheduled (${durationMs} ms)`
          : `Crossfade scheduled: ${current} → ${target} (${durationMs} ms)`;
      runUnlocked(notice, (unlockedAudio) => {
        if (unlockedAudio.music.getState().status === "stopped") {
          unlockedAudio.music.play(trackId, { fadeInMs: durationMs });
          return;
        }
        unlockedAudio.music.transitionTo(trackId, {
          type: "crossfade",
          durationMs
        });
      });
    },
    pauseMusic() {
      audio.music.pause();
      ui.setNotice("Music instance paused through MusicPlayer.");
    },
    resumeMusic() {
      runUnlocked("Music instance resumed through MusicPlayer", (instance) => {
        instance.music.resume();
      });
    },
    stopMusic() {
      audio.music.stop({ fadeMs: 350 });
      ui.setNotice("Music stopped with a 350 ms fade.");
    },
    setMusicIntensity(value) {
      audio.music.setIntensity(value, 180);
      ui.setNotice(`Adaptive music intensity set to ${Math.round(value * 100)}%.`);
    },
    playWeapon() {
      runUnlocked("Sequential weapon variation triggered", (instance) => {
        reportSfxResult(instance.sfx.play(AUDIO_LAB_IDS.sfx.weapon, { ownerId: "audio-lab" }));
      });
    },
    playWeaponBurst() {
      runUnlocked("Five-shot burst exercising a three-instance concurrency group", (instance) => {
        for (let index = 0; index < 5; index += 1) {
          schedule(() => {
            reportSfxResult(
              instance.sfx.play(AUDIO_LAB_IDS.sfx.weapon, {
                ownerId: "audio-lab.burst",
                priority: index
              }),
              false
            );
          }, index * 45);
        }
      });
    },
    playLayeredImpact() {
      runUnlocked("One logical impact started two native tracks", (instance) => {
        reportSfxResult(instance.sfx.play(AUDIO_LAB_IDS.sfx.impact));
      });
    },
    playUiClick(delayMs = 0) {
      runUnlocked(
        delayMs > 0 ? "UI click scheduled 500 ms ahead" : "UI click routed through sfx/ui",
        (instance) => {
          reportSfxResult(instance.sfx.play(AUDIO_LAB_IDS.sfx.ui, { delayMs }));
        }
      );
    },
    playDedupePair() {
      runUnlocked(
        "Duplicate SFX identity submitted twice; the second request should dedupe",
        (instance) => {
          dedupeSequence += 1;
          const dedupeKey = `audio-lab.dedupe.${dedupeSequence}`;
          reportSfxResult(instance.sfx.play(AUDIO_LAB_IDS.sfx.weapon, { dedupeKey }), false);
          reportSfxResult(instance.sfx.play(AUDIO_LAB_IDS.sfx.weapon, { dedupeKey }), false);
        }
      );
    },
    playDialogue(line) {
      runUnlocked(
        line === "operator"
          ? "Priority operator line replaced the current dialogue"
          : "Scout dialogue started on the dialogue bus",
        (instance) => {
          const dialogue = requireDialogue(instance);
          dialogue.play(AUDIO_LAB_IDS.dialogue[line], {
            interrupt: line === "operator" ? "replace-current" : "queue"
          });
        }
      );
    },
    enqueueDialogue(line) {
      runUnlocked(`${line} line added to the priority queue`, (instance) => {
        requireDialogue(instance).enqueue(AUDIO_LAB_IDS.dialogue[line]);
      });
    },
    skipDialogue() {
      const dialogue = requireDialogue(audio);
      const skipped = dialogue.skipCurrent();
      const next = dialogue.getState().current;
      ui.setNotice(
        !skipped
          ? "No active dialogue to skip."
          : next === undefined
            ? "Current dialogue skipped; playback stopped immediately."
            : `Current dialogue skipped; now playing ${next.lineId}.`
      );
    },
    setBusVolume(busId, volume) {
      audio.mix.setBus(busId, { volume }, 80);
      ui.setNotice(`${busId} bus target volume: ${Math.round(volume * 100)}%.`);
    },
    toggleBusMute(busId) {
      const instance = audio;
      const muted = !(instance.mix.getBus(busId)?.muted ?? false);
      instance.mix.setBus(busId, { muted });
      ui.setNotice(`${busId} bus ${muted ? "muted" : "unmuted"}.`);
    },
    setMixMode(mode) {
      setMixMode(mode);
    },
    toggleStereoPanLoop() {
      if (panLoop?.getState()) {
        panLoop.stop();
        panLoop = undefined;
        autoPan = false;
        ui.setAutoPan(false);
        ui.setNotice("Stereo pan tone stopped immediately.");
        return;
      }
      distanceLoop?.stop();
      distanceLoop = undefined;
      fieldLoop?.stop();
      fieldLoop = undefined;
      setListenerPosition(DEFAULT_FIELD_LISTENER);
      runUnlocked("Stereo pan tone started at a constant 100% gain", (instance) => {
        const result = instance.sfx.play(AUDIO_LAB_IDS.sfx.beacon, {
          ownerId: AUDIO_LAB_PAN_OWNER_ID,
          loop: true,
          pan: stereoPan,
          fadeInMs: 150
        });
        if (result.status === "playing" || result.status === "scheduled") {
          panLoop = result.handle;
        }
        reportSfxResult(result, false);
      });
    },
    setStereoPan(value) {
      autoPan = false;
      ui.setAutoPan(false);
      updateStereoPan(value);
      refreshUi();
      ui.setNotice(`Stereo pan set to ${formatSigned(stereoPan)} at 100% gain.`);
    },
    toggleAutoPan() {
      autoPan = !autoPan;
      ui.setAutoPan(autoPan);
      ui.setNotice(autoPan ? "Constant-gain pan sweep enabled." : "Pan sweep stopped.");
    },
    toggleDistanceLoop() {
      if (distanceLoop?.getState()) {
        distanceLoop.stop();
        distanceLoop = undefined;
        ui.setNotice("Distance attenuation tone stopped immediately.");
        return;
      }
      panLoop?.stop();
      panLoop = undefined;
      fieldLoop?.stop();
      fieldLoop = undefined;
      autoPan = false;
      ui.setAutoPan(false);
      setListenerPosition(DEFAULT_FIELD_LISTENER);
      runUnlocked(distanceNotice("Distance tone started"), (instance) => {
        const result = instance.sfx.play(AUDIO_LAB_IDS.sfx.beacon, {
          emitterId: AUDIO_LAB_DISTANCE_EMITTER_ID,
          ownerId: AUDIO_LAB_DISTANCE_OWNER_ID,
          loop: true,
          fadeInMs: 150
        });
        if (result.status === "playing" || result.status === "scheduled") {
          distanceLoop = result.handle;
        }
        reportSfxResult(result, false);
      });
    },
    setDistance(value) {
      updateDistance(value);
      refreshUi();
      ui.setNotice(distanceNotice("Emitter distance updated"));
    },
    toggleSpatialFieldLoop() {
      if (fieldLoop?.getState()) {
        fieldLoop.stop();
        fieldLoop = undefined;
        setListenerPosition(DEFAULT_FIELD_LISTENER);
        ui.setNotice("2D spatial field tone stopped immediately.");
        refreshUi();
        return;
      }
      panLoop?.stop();
      panLoop = undefined;
      distanceLoop?.stop();
      distanceLoop = undefined;
      autoPan = false;
      ui.setAutoPan(false);
      syncSpatialField();
      runUnlocked(spatialFieldNotice("2D field tone started"), (instance) => {
        const result = instance.sfx.play(AUDIO_LAB_IDS.sfx.spatialField, {
          emitterId: AUDIO_LAB_FIELD_EMITTER_ID,
          ownerId: AUDIO_LAB_FIELD_OWNER_ID,
          loop: true,
          fadeInMs: 150
        });
        if (result.status === "playing" || result.status === "scheduled") {
          fieldLoop = result.handle;
        }
        reportSfxResult(result, false);
      });
    },
    setSpatialFieldListener(point) {
      fieldListener = clampAudioLabSpatialPoint(point);
      if (fieldLoop?.getState()) {
        setListenerPosition(fieldListener);
      }
      refreshUi();
      ui.setNotice(spatialFieldNotice("Listener moved"));
    },
    setSpatialFieldEmitter(point) {
      fieldEmitter = clampAudioLabSpatialPoint(point);
      audio.spatial.setEmitter({
        id: AUDIO_LAB_FIELD_EMITTER_ID,
        transform: { position: fieldEmitter }
      });
      refreshUi();
      ui.setNotice(spatialFieldNotice("Emitter moved"));
    },
    resetSpatialField() {
      fieldListener = DEFAULT_FIELD_LISTENER;
      fieldEmitter = DEFAULT_FIELD_EMITTER;
      if (fieldLoop?.getState()) {
        syncSpatialField();
      } else {
        audio.spatial.setEmitter({
          id: AUDIO_LAB_FIELD_EMITTER_ID,
          transform: { position: fieldEmitter }
        });
      }
      refreshUi();
      ui.setNotice(spatialFieldNotice("2D field reset"));
    }
  };

  const { host, audio, assets, ui, dispose: release } = connect(actions);
  const unsubscribe = audio.subscribe(ui.pushEvent);
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    pendingTimers.clear();
    unsubscribe();
    panLoop?.stop();
    distanceLoop?.stop();
    fieldLoop?.stop();
    try {
      await host.dispose();
    } finally {
      await release?.();
    }
  };

  try {
    refreshUi();
    await host.boot();
    setListenerPosition(fieldListener);
    updateDistance(distanceMeters);
    audio.spatial.setEmitter({
      id: AUDIO_LAB_FIELD_EMITTER_ID,
      transform: { position: fieldEmitter }
    });
    await host.start();
    ui.setNotice("Ready. Any sound control can unlock the audio device.");
    refreshUi();
  } catch (error) {
    await dispose();
    throw error;
  }

  return {
    actions,
    tick(delta, now) {
      time += delta;
      host.tick(delta, now);
      for (const timer of pendingTimers) {
        if (timer.at > time) continue;
        pendingTimers.delete(timer);
        timer.action();
      }
      if (autoPan) updateStereoPan(Math.sin(time / 1_250));
      if (time - lastUiUpdate >= 1000 / 12) {
        lastUiUpdate = time;
        refreshUi();
      }
    },
    dispose
  };

  function refreshUi(): void {
    const instance = audio;
    const states = assets?.states() ?? [];
    ui.update({
      hostPhase: host.snapshot().phase,
      assetLoaded: states.filter((state) => state.status === "loaded").length,
      assetTotal: states.length,
      snapshot: instance.snapshot(),
      diagnostics: instance.diagnostics(),
      stereoPan,
      distanceMeters,
      fieldListener,
      fieldEmitter
    });
  }

  function runUnlocked(notice: string, action: (instance: GameAudio) => void): void {
    const instance = audio;
    void instance
      .unlock()
      .then((unlocked) => {
        if (disposed) return;
        if (!unlocked) {
          ui.setNotice(
            "Audio unlock was rejected. See device diagnostics and try Unlock device again."
          );
          return;
        }
        action(instance);
        ui.setNotice(notice);
        refreshUi();
      })
      .catch((error: unknown) => {
        if (!disposed) ui.setNotice(error instanceof Error ? error.message : String(error));
      });
  }

  function reportSfxResult(result: SfxPlayResult, updateNotice = true): void {
    if (!updateNotice) {
      return;
    }
    const notice =
      result.status === "rejected"
        ? `SFX rejected: ${result.reason}`
        : result.status === "deduplicated"
          ? "SFX request deduplicated."
          : `SFX ${result.status}: ${result.handle.id}`;
    ui.setNotice(notice);
  }

  function updateStereoPan(value: number): void {
    stereoPan = Math.max(-1, Math.min(1, value));
    panLoop?.set({ pan: stereoPan });
  }

  function updateDistance(value: number): void {
    distanceMeters = Math.max(0, Math.min(AUDIO_LAB_DISTANCE_SPATIAL.maxDistance, value));
    audio.spatial.setEmitter({
      id: AUDIO_LAB_DISTANCE_EMITTER_ID,
      transform: { position: { x: 0, y: distanceMeters } }
    });
  }

  function distanceNotice(prefix: string): string {
    const gain = audioLabDistanceGain(distanceMeters);
    return `${prefix}: ${distanceMeters.toFixed(1)} m → ${(gain * 100).toFixed(1)}% linear gain.`;
  }

  function setListenerPosition(position: AudioLabSpatialPoint): void {
    audio.spatial.setListener({
      id: AUDIO_LAB_LISTENER_ID,
      transform: { position },
      weight: 1
    });
  }

  function syncSpatialField(): void {
    setListenerPosition(fieldListener);
    audio.spatial.setEmitter({
      id: AUDIO_LAB_FIELD_EMITTER_ID,
      transform: { position: fieldEmitter }
    });
  }

  function spatialFieldNotice(prefix: string): string {
    const metrics = audioLabSpatialMetrics(fieldListener, fieldEmitter);
    return `${prefix}: ${metrics.distanceMeters.toFixed(1)} m · pan ${formatSigned(metrics.pan)} · ${(metrics.gain * 100).toFixed(1)}% gain.`;
  }

  function setMixMode(mode: AudioLabMixMode): void {
    const instance = audio;
    if (activeMixSnapshot) {
      instance.mix.deactivateSnapshot(activeMixSnapshot, 180);
      activeMixSnapshot = undefined;
    }
    if (mode !== "flat") {
      const snapshotId =
        mode === "music" ? AUDIO_LAB_IDS.snapshots.musicFocus : AUDIO_LAB_IDS.snapshots.sfxFocus;
      activeMixSnapshot = instance.mix.activateSnapshot(snapshotId, { fadeMs: 180 });
    }
    ui.setMixMode(mode);
    ui.setNotice(`${mode === "flat" ? "Flat" : `${mode.toUpperCase()} focus`} mix selected.`);
  }

  function schedule(action: () => void, delayMs: number): void {
    pendingTimers.add({ at: time + delayMs, action });
  }
}

function requireDialogue(audio: GameAudio) {
  if (!audio.dialogue) {
    throw new Error("Audio Lab requires the DialoguePlayer facade");
  }
  return audio.dialogue;
}

function formatSigned(value: number): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}`;
}

function musicProgramName(trackId: string | undefined): string {
  return (
    AUDIO_LAB_MUSIC_PROGRAMS.find((program) => program.id === trackId)?.label ??
    (trackId ? "Unknown program" : "Silence")
  );
}
