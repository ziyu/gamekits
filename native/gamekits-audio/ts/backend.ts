import {
  resolveAudioSpatialMix,
  type PlaybackInstanceState,
  type AudioBusState,
  type AudioEmitterState,
  type AudioListenerState
} from "@gamekits/audio-core";
import type { AudioBackend, AudioBackendEvent } from "@gamekits/audio-core/backend";
export interface PcmPort {
  unlock(): void | Promise<void>;
  register(id: number, b: Uint8Array): void | Promise<void>;
  release(id: number): void;
  start(
    h: number,
    id: number,
    offset: number,
    pitch: number,
    loop: boolean,
    level: number,
    pan: number,
    delay: number,
    fade: number,
    paused: boolean
  ): number;
  mix(h: number, level: number, pan: number, pitch: number, loop: boolean, fade: number): void;
  pause(h: number, paused: boolean): void;
  seek(h: number, offset: number): void;
  stop(h: number, fade: number): void;
  drain(): Iterable<number>;
  suspend(v: boolean): void;
  meter(reset: boolean): string;
  dispose(): void;
}
type Voice = {
  state: PlaybackInstanceState;
  tracks: Map<string, number>;
  manual: boolean;
  stopping: boolean;
};
export function createPcmBackend(output: PcmPort) {
  let next = 0,
    assetNext = 0;
  const voices = new Map<string, Voice>(),
    assets = new Map<string, number>();
  let buses = new Map<string, AudioBusState>(),
    emitters = new Map<string, AudioEmitterState>(),
    listeners: AudioListenerState[] = [],
    events: ((e: AudioBackendEvent) => void) | undefined,
    unlocked = false,
    suspended = false,
    disposed = false;
  function levels(s: PlaybackInstanceState) {
    const bus = buses.get(s.busId),
      emitter = s.emitterId ? emitters.get(s.emitterId) : undefined,
      source = s.transform ?? emitter?.transform,
      l = listeners[0];
    let gain = bus?.effectiveMuted ? 0 : (bus?.effectiveVolume ?? 1) * s.volume,
      pan = s.pan;
    if (s.spatial) {
      if (s.emitterId && !s.transform && !emitter?.active) gain = 0;
      else if (l && source) {
        const mix = resolveAudioSpatialMix(l.transform, source, s.spatial, s.pan);
        gain *= mix.gain;
        pan = mix.pan;
      }
    }
    return { gain, pan };
  }
  function refresh(v: Voice, fade: number) {
    if (v.stopping) return;
    const s = v.state,
      { gain, pan } = levels(s);
    for (const track of s.tracks) {
      const handle = v.tracks.get(track.id);
      if (handle === undefined) continue;
      output.mix(
        handle,
        gain * track.volume,
        pan,
        s.pitch * track.pitch,
        s.loop && (track.loop || !s.tracks.some((t) => t.loop)),
        fade
      );
      output.pause(handle, v.manual || !!buses.get(s.busId)?.effectivePaused);
    }
  }
  function poll() {
    if (disposed) return;
    const ended = new Set(output.drain());
    if (!ended.size) return;
    for (const [id, v] of [...voices]) {
      for (const [key, h] of v.tracks) if (ended.has(h)) v.tracks.delete(key);
      if (!v.tracks.size) {
        voices.delete(id);
        events?.({ type: "ended", instanceId: id, reason: v.stopping ? "stopped" : "completed" });
      }
    }
  }
  const backend: AudioBackend = {
    id: "gamekits.kira.pcm",
    capabilities: {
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
      authoredObjects: false
    },
    async unlock() {
      await output.unlock();
      unlocked = true;
      return true;
    },
    start(r) {
      const s = r.instance;
      if (
        !unlocked ||
        disposed ||
        suspended ||
        !s.tracks.length ||
        !s.tracks.every((t) => assets.has(t.asset.assetId))
      )
        return { accepted: false, reason: "unprepared-or-locked" };
      const v: Voice = { state: s, tracks: new Map(), manual: false, stopping: false };
      const { gain, pan } = levels(s);
      try {
        for (const t of s.tracks)
          v.tracks.set(
            t.id,
            output.start(
              ++next,
              assets.get(t.asset.assetId)!,
              t.startOffsetMs,
              s.pitch * t.pitch,
              s.loop && (t.loop || !s.tracks.some((x) => x.loop)),
              gain * t.volume,
              pan,
              r.delayMs,
              r.fadeInMs,
              r.paused
            )
          );
      } catch (e) {
        for (const h of v.tracks.values()) output.stop(h, 0);
        poll();
        return { accepted: false, reason: String(e) };
      }
      voices.set(s.id, v);
      return { accepted: true };
    },
    stop(ids, fade) {
      for (const id of ids) {
        const v = voices.get(id);
        if (v) {
          v.stopping = true;
          for (const h of v.tracks.values()) output.stop(h, fade);
        }
      }
      poll();
    },
    pause(ids) {
      for (const id of ids) {
        const v = voices.get(id);
        if (v) {
          v.manual = true;
          refresh(v, 0);
        }
      }
    },
    resume(ids) {
      for (const id of ids) {
        const v = voices.get(id);
        if (v) {
          v.manual = false;
          refresh(v, 15);
        }
      }
    },
    seek(id, ms) {
      const v = voices.get(id);
      if (!v || ms < 0 || !Number.isFinite(ms)) return false;
      for (const t of v.state.tracks) {
        const h = v.tracks.get(t.id);
        if (h !== undefined) output.seek(h, ms + t.startOffsetMs - v.state.positionMs);
      }
      return true;
    },
    updateInstances(updates) {
      for (const u of updates) {
        const v = voices.get(u.instanceId);
        if (v) {
          v.state = u.state;
          refresh(v, u.transitionMs || 80);
        }
      }
    },
    setBuses(values) {
      buses = new Map(values.map((b) => [b.id, b]));
      for (const v of voices.values()) refresh(v, 35);
    },
    setListeners(values) {
      listeners = values
        .filter((l) => l.weight > 0)
        .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
      for (const v of voices.values()) refresh(v, 80);
    },
    setEmitters(values) {
      emitters = new Map(values.map((e) => [e.id, e]));
      for (const v of voices.values()) refresh(v, 80);
    },
    setGlobalParameter() {},
    suspend() {
      output.suspend(true);
      suspended = true;
    },
    resumeOutput() {
      output.suspend(false);
      suspended = false;
    },
    setEventListener(f) {
      events = f;
    },
    snapshot() {
      return {
        id: backend.id,
        capabilities: backend.capabilities,
        activePlaybackInstances: voices.size,
        nativePlaybackCount: [...voices.values()].reduce((n, v) => n + v.tracks.size, 0),
        retainedCommands: 0,
        unlocked,
        suspended,
        disposed
      };
    },
    dispose() {
      disposed = true;
      events = undefined;
      output.dispose();
      voices.clear();
      assets.clear();
    }
  };
  return {
    backend,
    async prepare(id: string, b: Uint8Array) {
      const key = ++assetNext;
      await output.register(key, b);
      assets.set(id, key);
    },
    release(id: string) {
      const key = assets.get(id);
      if (key !== undefined) output.release(key);
      assets.delete(id);
    },
    poll,
    meter: (reset = false) =>
      disposed ? { registered: 0, disposed: true } : JSON.parse(output.meter(reset))
  };
}
