import { describe, expect, it } from "vitest";
import { createGameAudio } from "../../src/index";
import { createWebAudioBackend } from "../../src/backend/index";

class Param {
  value = 0;
  setValueAtTime(value: number): this {
    this.value = value;
    return this;
  }
  cancelAndHoldAtTime(): this {
    return this;
  }
  linearRampToValueAtTime(value: number): this {
    this.value = value;
    return this;
  }
}
class Node {
  disconnected = false;
  connect<T>(node: T): T {
    return node;
  }
  disconnect(): void {
    this.disconnected = true;
  }
}
class Gain extends Node {
  gain = new Param();
}
class Pan extends Node {
  pan = new Param();
}
class Source extends Node {
  playbackRate = new Param();
  buffer: AudioBuffer | null = null;
  loop = false;
  onended: (() => void) | null = null;
  offset = 0;
  start(_at: number, offset: number): void {
    this.offset = offset;
  }
  stop(): void {}
}
class Context {
  currentTime = 0;
  state = "suspended";
  destination = new Node();
  gains: Gain[] = [];
  pans: Pan[] = [];
  sources: Source[] = [];
  createGain(): Gain {
    const gain = new Gain();
    this.gains.push(gain);
    return gain;
  }
  createStereoPanner(): Pan {
    const pan = new Pan();
    this.pans.push(pan);
    return pan;
  }
  createBufferSource(): Source {
    const source = new Source();
    this.sources.push(source);
    return source;
  }
  async resume(): Promise<void> {
    this.state = "running";
  }
  async suspend(): Promise<void> {
    this.state = "suspended";
  }
  async close(): Promise<void> {
    this.state = "closed";
  }
}

describe("GameAudio native Web Audio output", () => {
  it("uses world-space mix, gesture unlock, independent mute and playback lifecycle", async () => {
    const context = new Context();
    const buffer = { duration: 20 } as AudioBuffer;
    const backend = createWebAudioBackend({
      contextFactory: () => context as unknown as AudioContext,
      resolveTrack: () => buffer,
      maxNativePlaybackCount: 4
    });
    const audio = createGameAudio({
      backend,
      sfx: [
        {
          id: "waterfall",
          loop: true,
          spatial: { minDistance: 2, maxDistance: 40, rolloff: "linear" },
          layers: [
            {
              id: "water",
              clips: [{ id: "stream", asset: { assetId: "water", type: "audio" }, loop: true }]
            }
          ]
        }
      ]
    });
    audio.spatial.setEmitter({
      id: "fall",
      transform: {
        position: { x: 0, y: 0 },
        sourceShape: {
          kind: "polyline",
          radius: 1,
          points: [
            { x: 0, y: 0 },
            { x: 0, y: 30 }
          ]
        }
      }
    });
    audio.spatial.setListener({ id: "main", transform: { position: { x: 1, y: 29 } } });
    expect(audio.sfx.play("waterfall", { emitterId: "fall" }).status).toBe("rejected");
    expect(await audio.unlock()).toBe(true);
    expect(context.sources).toHaveLength(0);
    const result = audio.sfx.play("waterfall", { emitterId: "fall" });
    if (result.status !== "playing") throw Error("Expected native playback");
    const mixGain = context.gains[0]!.gain;
    expect(mixGain.value).toBe(1);
    audio.spatial.setListener({ id: "main", transform: { position: { x: 20, y: 29 } } });
    expect(mixGain.value).toBeLessThan(0.7);
    const middle = mixGain.value;
    audio.spatial.setListener({ id: "main", transform: { position: { x: 35, y: 29 } } });
    expect(mixGain.value).toBeLessThan(middle);
    expect(context.sources).toHaveLength(1);
    audio.mix.setBus("sfx", { muted: true });
    expect(mixGain.value).toBe(0);
    audio.mix.setBus("sfx", { muted: false });
    expect(mixGain.value).toBeGreaterThan(0);
    context.currentTime = 2;
    expect(result.handle.pause()).toBe(true);
    expect(backend.snapshot().nativePlaybackCount).toBe(0);
    expect(result.handle.resume()).toBe(true);
    expect(context.sources.at(-1)!.offset).toBeCloseTo(2);
    expect(result.handle.seek(5000)).toBe(true);
    expect(context.sources.at(-1)!.offset).toBeCloseTo(5);
    audio.spatial.removeEmitter("fall");
    expect(mixGain.value).toBe(0);
    result.handle.stop();
    expect(backend.snapshot().activePlaybackInstances).toBe(0);
    audio.dispose();
    expect(context.state).toBe("closed");
    expect(context.gains.every((node) => node.disconnected)).toBe(true);
  });
});
