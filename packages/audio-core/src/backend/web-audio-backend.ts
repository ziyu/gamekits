import type { ResolvedAudioTrack } from "../catalog/source-definition";
import type { PlaybackInstanceState } from "../contracts/playback";
import type { AudioBusState } from "../mix/mix-types";
import type { AudioEmitterState, AudioListenerState } from "../spatial/spatial-types";
import { resolveAudioSpatialMix } from "../spatial/spatial-mix";
import type { AudioBackend } from "./audio-backend";
import type { AudioBackendCapabilities } from "./backend-capabilities";
import type { AudioBackendEvent } from "./backend-events";
import type { BackendPlaybackRequest } from "./backend-requests";

export type WebAudioPreparedClip = {
  buffer: AudioBuffer;
  volume?: number | undefined;
  pitch?: number | undefined;
  loop?: boolean | undefined;
  startOffsetMs?: number | undefined;
};

export type CreateWebAudioBackendOptions = {
  /** Return already prepared, verified audio. Never fetch from start(). */
  resolveTrack(track: ResolvedAudioTrack): AudioBuffer | undefined;
  /** Optional engine-independent authored object adapter. */
  resolveObject?(key: string): ReadonlyArray<WebAudioPreparedClip> | undefined;
  contextFactory?: (() => AudioContext) | undefined;
  maxNativePlaybackCount?: number | undefined;
  spatialTransitionMs?: number | undefined;
};

type Track = {
  id: string;
  buffer: AudioBuffer;
  volume: number;
  pitch: number;
  loop: boolean;
  baseOffset: number;
  cursor: number;
  delay: number;
  startedAt: number;
  rate: number;
  finished: boolean;
  node?: AudioBufferSourceNode | undefined;
  level?: GainNode | undefined;
};

type Voice = {
  state: PlaybackInstanceState;
  emitter?: AudioEmitterState | undefined;
  tracks: Track[];
  output: GainNode;
  envelope: GainNode;
  panner?: StereoPannerNode | undefined;
  manuallyPaused: boolean;
  busPaused: boolean;
  stopping: boolean;
};

const CAPABILITIES: AudioBackendCapabilities = {
  pause: true,
  seek: true,
  fades: true,
  scheduledStart: true,
  multipleTracks: true,
  spatial: true,
  multipleListeners: false,
  parameters: false,
  markers: false,
  streaming: false,
  authoredObjects: true
};
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

/** Native Web Audio output for createGameAudio. Catalog, policy, budgets,
 * instance handles and mixer remain owned by audio-core. Asset preparation
 * is deliberately outside synchronous playback admission. */
export function createWebAudioBackend(options: CreateWebAudioBackendOptions): AudioBackend {
  const id = "gamekits.web-audio";
  const maxNative = Math.max(1, Math.floor(options.maxNativePlaybackCount ?? 128));
  const smoothing = Math.max(0, options.spatialTransitionMs ?? 80);
  const voices = new Map<string, Voice>();
  const buses = new Map<string, AudioBusState>();
  let listeners: AudioListenerState[] = [];
  let emitters = new Map<string, AudioEmitterState>();
  let context: AudioContext | undefined;
  let destination: AudioNode | undefined;
  let limiter: DynamicsCompressorNode | undefined;
  let eventListener: ((event: AudioBackendEvent) => void) | undefined;
  let disposed = false;
  let unlocked = false;
  let suspended = false;
  let unlockAttempt: Promise<boolean> | undefined;

  const backend: AudioBackend = {
    id,
    capabilities: { ...CAPABILITIES, authoredObjects: options.resolveObject !== undefined },
    start(request) {
      if (disposed || suspended || !unlocked || context?.state !== "running" || !destination) {
        return { accepted: false, reason: "audio-not-ready" };
      }
      if (voices.has(request.instance.id)) return { accepted: false, reason: "duplicate-instance" };
      const audio = context;
      let voice: Voice | undefined;
      try {
        const tracks = prepareTracks(request);
        const reserved = [...voices.values()].reduce((sum, item) => sum + item.tracks.length, 0);
        if (!tracks.length || reserved + tracks.length > maxNative) {
          return { accepted: false, reason: "native-playback-capacity-or-missing-buffer" };
        }
        const output = audio.createGain();
        const envelope = audio.createGain();
        const panner =
          typeof audio.createStereoPanner === "function" ? audio.createStereoPanner() : undefined;
        voice = {
          state: structuredClone(request.instance),
          emitter: request.emitter === undefined ? undefined : structuredClone(request.emitter),
          tracks,
          output,
          envelope,
          panner,
          manuallyPaused: false,
          busPaused: request.paused,
          stopping: false
        };
        output.connect(envelope);
        if (panner) envelope.connect(panner).connect(destination);
        else envelope.connect(destination);
        const now = audio.currentTime;
        const mix = voiceMix(voice, request.muted);
        output.gain.setValueAtTime(mix.volume, now);
        panner?.pan.setValueAtTime(mix.pan, now);
        envelope.gain.setValueAtTime(request.fadeInMs > 0 ? 0 : 1, now);
        if (request.fadeInMs > 0) {
          const at = now + request.delayMs / 1000;
          envelope.gain.setValueAtTime(0, at);
          envelope.gain.linearRampToValueAtTime(1, at + request.fadeInMs / 1000);
        }
        if (!voice.busPaused) {
          for (const track of tracks) startTrack(voice, track);
        }
        if (tracks.every((track) => track.finished)) {
          release(voice);
          return { accepted: false, reason: "empty-playback" };
        }
        voices.set(voice.state.id, voice);
        return { accepted: true };
      } catch {
        if (voice) release(voice);
        return { accepted: false, reason: "native-start-failed" };
      }
    },
    stop(ids, fadeMs) {
      for (const instanceId of ids) {
        const voice = voices.get(instanceId);
        if (!voice || voice.stopping) continue;
        if (!context || fadeMs <= 0 || !voice.tracks.some((track) => track.node)) {
          finish(voice, "stopped");
          continue;
        }
        voice.stopping = true;
        const now = context.currentTime;
        ramp(voice.envelope.gain, 0, now, fadeMs);
        for (const track of voice.tracks) {
          if (track.node) {
            try {
              track.node.stop(now + fadeMs / 1000);
            } catch {
              detach(track);
            }
          }
        }
        if (!voice.tracks.some((track) => track.node)) finish(voice, "stopped");
      }
    },
    pause(ids) {
      for (const instanceId of ids) {
        const voice = voices.get(instanceId);
        if (!voice || voice.stopping || voice.manuallyPaused) continue;
        if (!voice.busPaused) freeze(voice);
        voice.manuallyPaused = true;
      }
    },
    resume(ids) {
      for (const instanceId of ids) {
        const voice = voices.get(instanceId);
        if (!voice || voice.stopping || !voice.manuallyPaused) continue;
        voice.manuallyPaused = false;
        if (!voice.busPaused) restart(voice);
      }
    },
    seek(instanceId, positionMs) {
      const voice = voices.get(instanceId);
      if (!voice || voice.stopping || !Number.isFinite(positionMs) || positionMs < 0) return false;
      for (const track of voice.tracks) {
        detach(track);
        track.cursor = track.baseOffset + positionMs / 1000;
        track.delay = 0;
        track.finished = false;
      }
      if (!voice.manuallyPaused && !voice.busPaused) restart(voice);
      return true;
    },
    updateInstances(updates) {
      for (const update of updates) {
        const voice = voices.get(update.instanceId);
        if (!voice || voice.stopping) continue;
        voice.state = structuredClone(update.state);
        voice.emitter = update.emitter === undefined ? undefined : structuredClone(update.emitter);
        for (const track of voice.tracks) {
          const authored = voice.state.tracks.find((entry) => entry.id === track.id);
          if (authored) {
            track.volume = authored.volume;
            track.pitch = authored.pitch;
            track.loop =
              voice.state.loop &&
              (authored.loop || !voice.state.tracks.some((entry) => entry.loop));
          } else if (!voice.state.tracks.length) {
            track.loop = voice.state.loop;
          }
          if (track.node && context) {
            const now = context.currentTime;
            if (now >= track.startedAt) {
              track.cursor += (now - track.startedAt) * track.rate;
              track.startedAt = now;
            }
            track.rate = rateFor(voice, track);
            track.node.playbackRate.setValueAtTime(track.rate, now);
            track.node.loop = track.loop;
            if (track.level) ramp(track.level.gain, track.volume, now, update.transitionMs);
          }
        }
        refresh(voice, update.transitionMs || smoothing);
      }
    },
    setBuses(values) {
      buses.clear();
      for (const bus of values) buses.set(bus.id, { ...bus });
      for (const voice of voices.values()) {
        if (voice.stopping) continue;
        const paused = buses.get(voice.state.busId)?.effectivePaused ?? false;
        if (paused !== voice.busPaused) {
          if (paused && !voice.manuallyPaused) freeze(voice);
          voice.busPaused = paused;
          if (!paused && !voice.manuallyPaused) restart(voice);
        }
        refresh(voice, 35);
      }
    },
    setListeners(values) {
      listeners = structuredClone(values);
      for (const voice of voices.values()) refresh(voice, smoothing);
    },
    setEmitters(values) {
      emitters = new Map(values.map((emitter) => [emitter.id, structuredClone(emitter)]));
      for (const voice of voices.values()) {
        if (voice.state.emitterId !== undefined && voice.state.transform === undefined) {
          voice.emitter = emitters.get(voice.state.emitterId);
        }
        refresh(voice, smoothing);
      }
    },
    setGlobalParameter() {},
    unlock() {
      if (disposed) return false;
      if (unlockAttempt) return unlockAttempt;
      try {
        if (!context) {
          const Constructor = globalThis.AudioContext;
          context = options.contextFactory?.() ?? (Constructor ? new Constructor() : undefined);
          if (!context) return false;
          if (typeof context.createDynamicsCompressor === "function") {
            limiter = context.createDynamicsCompressor();
            limiter.threshold.value = -10;
            limiter.knee.value = 10;
            limiter.ratio.value = 8;
            limiter.attack.value = 0.003;
            limiter.release.value = 0.18;
            limiter.connect(context.destination);
          }
          destination = limiter ?? context.destination;
        }
        const audio = context;
        const attempt = Promise.resolve(audio.resume())
          .then(async () => {
            if (disposed) return false;
            unlocked = audio.state === "running";
            if (suspended && unlocked) await audio.suspend();
            return unlocked;
          })
          .catch(() => false)
          .finally(() => {
            if (unlockAttempt === attempt) unlockAttempt = undefined;
          });
        unlockAttempt = attempt;
        return attempt;
      } catch {
        return false;
      }
    },
    suspend() {
      suspended = true;
      void context?.suspend().catch(() => {});
    },
    resumeOutput() {
      suspended = false;
      const audio = context;
      if (audio && unlocked && !disposed) {
        void audio
          .resume()
          .then(() => {
            if (suspended && !disposed) return audio.suspend();
          })
          .catch(() => {});
      }
    },
    setEventListener(listener) {
      eventListener = listener;
    },
    snapshot() {
      return {
        id,
        activePlaybackInstances: voices.size,
        nativePlaybackCount: [...voices.values()].reduce(
          (sum, voice) => sum + voice.tracks.filter((track) => track.node !== undefined).length,
          0
        ),
        retainedCommands: 0,
        unlocked,
        suspended,
        disposed,
        capabilities: { ...backend.capabilities },
        details: {
          maxNativePlaybackCount: maxNative,
          emitters: emitters.size,
          listeners: listeners.length
        }
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      eventListener = undefined;
      for (const voice of voices.values()) release(voice);
      voices.clear();
      buses.clear();
      emitters.clear();
      listeners = [];
      limiter?.disconnect();
      limiter = undefined;
      destination = undefined;
      void context?.close().catch(() => {});
      context = undefined;
      unlocked = false;
    }
  };

  return backend;

  function prepareTracks(request: BackendPlaybackRequest): Track[] {
    const state = request.instance;
    const authoredClips =
      state.tracks.length || state.backendObject === undefined
        ? []
        : (options.resolveObject?.(state.backendObject) ?? []);
    const source = state.tracks.length
      ? state.tracks.map((track) => ({
          id: track.id,
          buffer: options.resolveTrack(track),
          volume: track.volume,
          pitch: track.pitch,
          loop: state.loop && (track.loop || !state.tracks.some((entry) => entry.loop)),
          startOffsetMs: track.startOffsetMs
        }))
      : authoredClips.map((clip, index) => ({
          ...clip,
          id: "object:" + index,
          loop: state.loop && (clip.loop ?? true),
          startOffsetMs: (clip.startOffsetMs ?? 0) + state.positionMs
        }));
    if (
      !source.length ||
      source.some(
        (clip) =>
          !clip.buffer || !Number.isFinite(clip.buffer.duration) || clip.buffer.duration <= 0
      )
    ) {
      return [];
    }
    return source.map((clip) => {
      const offset = Math.max(0, clip.startOffsetMs ?? 0) / 1000;
      return {
        id: clip.id,
        buffer: clip.buffer!,
        volume: clamp(clip.volume ?? 1, 0, 1),
        pitch: clip.pitch ?? 1,
        loop: clip.loop ?? false,
        baseOffset: Math.max(0, offset - state.positionMs / 1000),
        cursor: offset,
        delay: Math.max(0, request.delayMs) / 1000,
        startedAt: 0,
        rate: 1,
        finished: false
      };
    });
  }

  function rateFor(voice: Voice, track: Track): number {
    return clamp(voice.state.pitch * track.pitch, 0.125, 8);
  }

  function startTrack(voice: Voice, track: Track): void {
    if (!context || track.finished) return;
    const audio = context;
    if (!track.loop && track.cursor >= track.buffer.duration) {
      track.finished = true;
      return;
    }
    const node = audio.createBufferSource();
    const level = audio.createGain();
    track.node = node;
    track.level = level;
    track.rate = rateFor(voice, track);
    track.startedAt = audio.currentTime + track.delay;
    track.delay = 0;
    node.buffer = track.buffer;
    node.loop = track.loop;
    node.playbackRate.setValueAtTime(track.rate, audio.currentTime);
    level.gain.setValueAtTime(track.volume, audio.currentTime);
    node.connect(level).connect(voice.output);
    node.onended = () => {
      if (track.node !== node) return;
      detach(track, false);
      track.finished = true;
      if (
        voice.stopping
          ? !voice.tracks.some((entry) => entry.node)
          : voice.tracks.every((entry) => entry.finished)
      ) {
        finish(voice, voice.stopping ? "stopped" : "completed");
      }
    };
    node.start(track.startedAt, track.loop ? track.cursor % track.buffer.duration : track.cursor);
  }

  function detach(track: Track, stop = true): void {
    const node = track.node;
    track.node = undefined;
    if (node) {
      node.onended = null;
      if (stop) {
        try {
          node.stop();
        } catch {}
      }
      node.disconnect();
    }
    track.level?.disconnect();
    track.level = undefined;
  }

  function freeze(voice: Voice): void {
    if (!context) return;
    const now = context.currentTime;
    for (const track of voice.tracks) {
      if (!track.node) continue;
      track.cursor += Math.max(0, now - track.startedAt) * track.rate;
      track.delay = Math.max(0, track.startedAt - now);
      detach(track);
    }
  }

  function restart(voice: Voice): void {
    if (voice.stopping || !context) return;
    try {
      ramp(voice.envelope.gain, 1, context.currentTime, 15);
      for (const track of voice.tracks) if (!track.node) startTrack(voice, track);
      if (voice.tracks.every((track) => track.finished)) finish(voice, "completed");
    } catch {
      finish(voice, "failed");
    }
  }

  function release(voice: Voice): void {
    for (const track of voice.tracks) detach(track);
    voice.output.disconnect();
    voice.envelope.disconnect();
    voice.panner?.disconnect();
  }

  function finish(voice: Voice, reason: "completed" | "stopped" | "failed"): void {
    if (voices.get(voice.state.id) !== voice) return;
    voices.delete(voice.state.id);
    release(voice);
    eventListener?.({ type: "ended", instanceId: voice.state.id, reason });
  }

  function voiceMix(voice: Voice, initialMuted = false): { volume: number; pan: number } {
    const state = voice.state;
    const bus = buses.get(state.busId);
    const volume =
      initialMuted || bus?.effectiveMuted ? 0 : state.volume * (bus?.effectiveVolume ?? 1);
    if (!state.spatial) return { volume, pan: state.pan };
    const source = state.transform ?? voice.emitter?.transform;
    if (!state.transform && state.emitterId && (!voice.emitter || !voice.emitter.active)) {
      return { volume: 0, pan: state.pan };
    }
    const listener = listeners
      .filter((entry) => entry.weight > 0)
      .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))[0];
    if (!source || !listener) return { volume, pan: state.pan };
    const mix = resolveAudioSpatialMix(listener.transform, source, state.spatial, state.pan);
    return { volume: volume * mix.gain, pan: mix.pan };
  }

  function refresh(voice: Voice, transitionMs: number): void {
    if (!context || voice.stopping) return;
    const mix = voiceMix(voice);
    ramp(voice.output.gain, mix.volume, context.currentTime, transitionMs);
    if (voice.panner) ramp(voice.panner.pan, mix.pan, context.currentTime, transitionMs);
  }
}

function ramp(parameter: AudioParam, value: number, now: number, durationMs: number): void {
  if (typeof parameter.cancelAndHoldAtTime === "function") parameter.cancelAndHoldAtTime(now);
  else {
    const previous = parameter.value;
    parameter.cancelScheduledValues(now);
    parameter.setValueAtTime(previous, now);
  }
  if (durationMs > 0) parameter.linearRampToValueAtTime(value, now + durationMs / 1000);
  else parameter.setValueAtTime(value, now);
}
