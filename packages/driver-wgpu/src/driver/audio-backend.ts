import {
  resolveAudioSpatialMix,
  type AudioBusState,
  type AudioEmitterState,
  type AudioListenerState,
  type AudioParameterId,
  type AudioParameterValue,
  type PlaybackInstanceId,
  type PlaybackInstanceState
} from "@gamekits/audio-core";
import type {
  AudioBackend,
  AudioBackendCapabilities,
  AudioBackendEvent,
  AudioBackendSnapshot,
  BackendPlaybackRequest,
  BackendPlaybackUpdate,
  BackendStartResult
} from "@gamekits/audio-core/backend";
import type { WgpuAudioStats, WgpuNativeHostBridge } from "./types";

export type WgpuAudioBackend = AudioBackend & {
  pollEvents(): number;
  nativeStats(): WgpuAudioStats | undefined;
};

export type CreateWgpuAudioBackendOptions = {
  id?: string | undefined;
  bridge: () => WgpuNativeHostBridge | undefined;
};

const CAPABILITIES: AudioBackendCapabilities = {
  pause: true,
  seek: true,
  fades: true,
  scheduledStart: false,
  multipleTracks: true,
  spatial: true,
  multipleListeners: true,
  parameters: true,
  markers: false,
  streaming: false,
  authoredObjects: true
};

type ActiveVoice = {
  instance: PlaybackInstanceState;
  emitter?: AudioEmitterState | undefined;
  muted: boolean;
  paused: boolean;
};

/**
 * Native Rust audio backend implementing `@gamekits/audio-core/backend` (zero Web Audio API).
 * All music/SFX/bus/spatial policy stays inside `@gamekits/audio-core`; this adapter computes
 * stereo mix targets via `resolveAudioSpatialMix` and forwards narrow commands to the Rust
 * `cpal` / headless-virtual mixer.
 */
export function createWgpuAudioBackend(options: CreateWgpuAudioBackendOptions): WgpuAudioBackend {
  const id = options.id ?? "audio.wgpu.native";
  const active = new Map<PlaybackInstanceId, ActiveVoice>();
  const buses = new Map<string, AudioBusState>();
  const listeners = new Map<string, AudioListenerState>();
  const emitters = new Map<string, AudioEmitterState>();
  const parameters: Record<string, AudioParameterValue> = {};
  let eventListener: ((event: AudioBackendEvent) => void) | undefined;
  let unlocked = false;
  let suspended = false;
  let disposed = false;
  let commandCount = 0;

  const sendCommand = (payload: Record<string, unknown>): boolean => {
    commandCount += 1;
    const bridge = options.bridge();
    if (!bridge?.audioCommand) {
      return true;
    }
    return bridge.audioCommand(JSON.stringify(payload));
  };

  const resolveSpatialGainAndPan = (
    instance: PlaybackInstanceState,
    emitterOverride?: AudioEmitterState
  ): { gain: number; pan: number } => {
    const baseVolume = Math.max(0, instance.effectiveVolume);
    const basePan = clamp(instance.pan, -1, 1);
    const spatialDef = instance.spatial;
    const sourceTransform =
      emitterOverride?.transform ??
      (instance.emitterId ? emitters.get(instance.emitterId)?.transform : undefined) ??
      instance.transform;

    if (!spatialDef || !sourceTransform || listeners.size === 0) {
      return { gain: baseVolume, pan: basePan };
    }

    let weightedGain = 0;
    let weightedPan = 0;
    let totalWeight = 0;
    for (const listener of listeners.values()) {
      const weight = Math.max(0, listener.weight);
      if (weight <= 0) continue;
      const mix = resolveAudioSpatialMix(listener.transform, sourceTransform, spatialDef, basePan);
      weightedGain += mix.gain * weight;
      weightedPan += mix.pan * weight;
      totalWeight += weight;
    }
    if (totalWeight <= 0) {
      return { gain: baseVolume, pan: basePan };
    }
    return {
      gain: baseVolume * (weightedGain / totalWeight),
      pan: clamp(weightedPan / totalWeight, -1, 1)
    };
  };

  const syncAllActiveSpatial = (): void => {
    if (active.size === 0) {
      return;
    }
    const updates: Array<{
      instanceId: string;
      volume: number;
      pan: number;
      pitch: number;
      loop: boolean;
      paused: boolean;
    }> = [];
    for (const voice of active.values()) {
      const emitter = voice.instance.emitterId
        ? emitters.get(voice.instance.emitterId)
        : voice.emitter;
      const { gain, pan } = resolveSpatialGainAndPan(voice.instance, emitter);
      updates.push({
        instanceId: voice.instance.id,
        volume: voice.muted ? 0 : gain,
        pan,
        pitch: voice.instance.pitch,
        loop: voice.instance.loop,
        paused: voice.paused || voice.instance.status === "paused"
      });
    }
    sendCommand({ type: "updateInstances", updates });
  };

  return {
    id,
    capabilities: { ...CAPABILITIES },
    start(request: BackendPlaybackRequest): BackendStartResult {
      if (disposed) {
        return { accepted: false, reason: "backend-disposed" };
      }
      if (request.listeners.length > 0) {
        for (const listener of request.listeners) {
          listeners.set(listener.id, listener);
        }
      }
      if (request.emitter) {
        emitters.set(request.emitter.id, request.emitter);
      }

      const inst = request.instance;
      const { gain, pan } = resolveSpatialGainAndPan(inst, request.emitter);
      const firstClipId = inst.tracks[0]?.id ?? inst.backendObject ?? inst.sourceId;

      const accepted = sendCommand({
        type: "start",
        instanceId: inst.id,
        category: inst.category,
        sourceId: inst.sourceId,
        clipId: firstClipId,
        busId: inst.busId,
        volume: request.muted ? 0 : gain,
        pan,
        pitch: inst.pitch,
        loop: inst.loop,
        paused: request.paused || inst.status === "paused",
        positionMs: inst.positionMs
      });
      if (!accepted) {
        return { accepted: false, reason: "native-host-rejected" };
      }
      active.set(inst.id, {
        instance: structuredClone(inst),
        ...(request.emitter === undefined ? {} : { emitter: structuredClone(request.emitter) }),
        muted: request.muted,
        paused: request.paused
      });
      return { accepted: true };
    },
    stop(instanceIds: PlaybackInstanceId[], fadeMs: number) {
      if (instanceIds.length === 0) {
        return;
      }
      sendCommand({ type: "stop", instanceIds: [...instanceIds], fadeMs });
      if (fadeMs <= 5) {
        for (const instanceId of instanceIds) {
          if (active.delete(instanceId)) {
            eventListener?.({ type: "ended", instanceId, reason: "stopped" });
          }
        }
      }
    },
    pause(instanceIds: PlaybackInstanceId[]) {
      if (instanceIds.length === 0) {
        return;
      }
      for (const instanceId of instanceIds) {
        const voice = active.get(instanceId);
        if (voice) {
          voice.paused = true;
          voice.instance.status = "paused";
        }
      }
      sendCommand({ type: "pause", instanceIds: [...instanceIds] });
    },
    resume(instanceIds: PlaybackInstanceId[]) {
      if (instanceIds.length === 0) {
        return;
      }
      for (const instanceId of instanceIds) {
        const voice = active.get(instanceId);
        if (voice) {
          voice.paused = false;
          voice.instance.status = "playing";
        }
      }
      sendCommand({ type: "resume", instanceIds: [...instanceIds] });
    },
    seek(instanceId: PlaybackInstanceId, positionMs: number): boolean {
      const voice = active.get(instanceId);
      if (!voice) {
        return false;
      }
      voice.instance.positionMs = Math.max(0, positionMs);
      return sendCommand({ type: "seek", instanceId, positionMs: Math.max(0, positionMs) });
    },
    updateInstances(updates: BackendPlaybackUpdate[]) {
      if (updates.length === 0) {
        return;
      }
      const payloadUpdates: Array<{
        instanceId: string;
        volume: number;
        pan: number;
        pitch: number;
        loop: boolean;
        paused: boolean;
      }> = [];
      for (const update of updates) {
        const voice = active.get(update.instanceId);
        if (voice) {
          voice.instance = structuredClone(update.state);
          if (update.emitter) {
            voice.emitter = structuredClone(update.emitter);
          }
        }
        const { gain, pan } = resolveSpatialGainAndPan(update.state, update.emitter);
        payloadUpdates.push({
          instanceId: update.instanceId,
          volume: gain,
          pan,
          pitch: update.state.pitch,
          loop: update.state.loop,
          paused: update.state.status === "paused"
        });
      }
      sendCommand({ type: "updateInstances", updates: payloadUpdates });
    },
    setBuses(values: AudioBusState[]) {
      buses.clear();
      for (const bus of values) {
        buses.set(bus.id, { ...bus });
      }
      sendCommand({
        type: "setBuses",
        buses: values.map((bus) => ({
          id: bus.id,
          effectiveVolume: bus.effectiveVolume,
          effectiveMuted: bus.effectiveMuted,
          effectivePaused: bus.effectivePaused
        }))
      });
    },
    setListeners(values: AudioListenerState[]) {
      listeners.clear();
      for (const listener of values) {
        listeners.set(listener.id, structuredClone(listener));
      }
      syncAllActiveSpatial();
    },
    setEmitters(values: AudioEmitterState[]) {
      emitters.clear();
      for (const emitter of values) {
        emitters.set(emitter.id, structuredClone(emitter));
      }
      syncAllActiveSpatial();
    },
    setGlobalParameter(parameterId: AudioParameterId, value: AudioParameterValue) {
      parameters[parameterId] = value;
    },
    unlock(): boolean {
      unlocked = sendCommand({ type: "unlock" });
      return unlocked;
    },
    suspend() {
      suspended = true;
      sendCommand({ type: "suspend" });
    },
    resumeOutput() {
      suspended = false;
      sendCommand({ type: "resumeOutput" });
    },
    setEventListener(listener) {
      eventListener = listener;
    },
    pollEvents(): number {
      const bridge = options.bridge();
      const events = bridge?.pollAudioEvents?.();
      if (!events || events.length === 0) {
        return 0;
      }
      let dispatched = 0;
      for (const raw of events) {
        if (raw.type === "ended") {
          const reason =
            raw.reason === "completed" || raw.reason === "stopped" || raw.reason === "failed"
              ? raw.reason
              : "completed";
          active.delete(raw.instanceId);
          eventListener?.({
            type: "ended",
            instanceId: raw.instanceId,
            reason
          });
          dispatched += 1;
        }
      }
      return dispatched;
    },
    nativeStats(): WgpuAudioStats | undefined {
      return options.bridge()?.getAudioStats?.();
    },
    snapshot(): AudioBackendSnapshot {
      const native = options.bridge()?.getAudioStats?.();
      return {
        id,
        activePlaybackInstances: active.size,
        nativePlaybackCount: native?.activeVoices ?? active.size,
        retainedCommands: commandCount,
        unlocked,
        suspended,
        disposed,
        capabilities: { ...CAPABILITIES },
        details: {
          mode: native?.mode ?? "virtual-fallback",
          buses: buses.size,
          listeners: listeners.size,
          emitters: emitters.size,
          parameters: Object.keys(parameters).length,
          ...(native === undefined
            ? {}
            : {
                eventsStarted: native.eventsStarted,
                sfxStarted: native.sfxStarted,
                musicStarted: native.musicStarted,
                completedEvents: native.completedEvents
              })
        }
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      sendCommand({ type: "dispose" });
      active.clear();
      buses.clear();
      listeners.clear();
      emitters.clear();
      eventListener = undefined;
      disposed = true;
    }
  };
}

function clamp(v: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, v));
}
