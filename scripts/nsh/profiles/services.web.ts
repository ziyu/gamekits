import { createWebAudioBackend } from "@gamekits/audio-core/backend";
import { createIndexedDbSaveStore } from "@gamekits/save-indexeddb";
import type { ServicesProfile } from "../../../fixtures/nsh-conformance/services/types";

export const servicesProfile: ServicesProfile = (id) => {
  const store = createIndexedDbSaveStore({
    databaseName: `gamekits.nsh.${id}.saves.v1`,
    maxSaveBytes: 1 << 20
  });
  // NSH runs app ES modules in a hidden same-origin iframe; gestures belong to the page that draws the controls.
  const page = (window.frameElement?.tagName === "IFRAME" ? window.parent : window) as Window &
    typeof globalThis;

  const buffers = new Map<string, AudioBuffer>();
  let ctx: AudioContext | undefined;
  let leftAnalyser: AnalyserNode | undefined;
  let rightAnalyser: AnalyserNode | undefined;
  let leftSamples: Float32Array<ArrayBuffer> | undefined;
  let rightSamples: Float32Array<ArrayBuffer> | undefined;
  let peak: [number, number] = [0, 0];
  let polls = 0;

  const ensureContext = () => {
    if (ctx) return ctx;
    const audio = new page.AudioContext();
    const attachTap = (node: AudioNode) => {
      if (leftAnalyser || typeof audio.createChannelSplitter !== "function") return;
      const splitter = audio.createChannelSplitter(2);
      const left = audio.createAnalyser();
      const right = audio.createAnalyser();
      left.fftSize = 2048;
      right.fftSize = 2048;
      node.connect(splitter);
      splitter.connect(left, 0);
      splitter.connect(right, 1);
      leftAnalyser = left;
      rightAnalyser = right;
      leftSamples = new Float32Array(new ArrayBuffer(left.fftSize * 4));
      rightSamples = new Float32Array(new ArrayBuffer(right.fftSize * 4));
    };
    if (typeof audio.createDynamicsCompressor === "function") {
      const orig = audio.createDynamicsCompressor.bind(audio);
      audio.createDynamicsCompressor = () => {
        const compressor = orig();
        attachTap(compressor);
        return compressor;
      };
    }
    ctx = audio;
    return audio;
  };

  const samplePeak = () => {
    if (!leftAnalyser || !rightAnalyser || !leftSamples || !rightSamples) return;
    leftAnalyser.getFloatTimeDomainData(leftSamples);
    rightAnalyser.getFloatTimeDomainData(rightSamples);
    let maxL = peak[0];
    let maxR = peak[1];
    for (let i = 0; i < leftSamples.length; i += 1) {
      const l = Math.abs(leftSamples[i]!);
      if (l > maxL) maxL = l;
      const r = Math.abs(rightSamples[i]!);
      if (r > maxR) maxR = r;
    }
    peak = [maxL, maxR];
  };

  const backend = createWebAudioBackend({
    contextFactory: ensureContext,
    resolveTrack: (track) => buffers.get(track.asset.assetId)
  });

  return {
    backend,
    store,
    async prepare(assetId, bytes) {
      const audio = ensureContext();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const decoded = await audio.decodeAudioData(copy.buffer);
      buffers.set(assetId, decoded);
    },
    release(assetId) {
      buffers.delete(assetId);
    },
    poll() {
      polls += 1;
      samplePeak();
    },
    meter(reset = false) {
      samplePeak();
      const snapshot = backend.snapshot();
      const out = {
        engine: "web-audio",
        backendId: backend.id,
        device: "Web Audio API → AudioContext.destination",
        state: ctx?.state ?? "uninitialized",
        sampleRate: ctx?.sampleRate ?? 0,
        channels: ctx?.destination.channelCount ?? 2,
        seconds: ctx?.currentTime ?? 0,
        baseLatency: ctx?.baseLatency ?? null,
        outputLatency:
          (ctx as (AudioContext & { outputLatency?: number }) | undefined)?.outputLatency ?? null,
        callbacks: polls,
        frames: ctx ? Math.round(ctx.currentTime * ctx.sampleRate) : 0,
        peak: [peak[0], peak[1]],
        registered: buffers.size,
        tracks: snapshot.nativePlaybackCount,
        disposed: snapshot.disposed,
        error: null
      };
      if (reset) peak = [0, 0];
      return out;
    },
    closeStore: () => store.dispose()
  };
};
