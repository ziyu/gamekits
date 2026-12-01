import { describe, expect, it } from "vitest";
import {
  createGameAudio,
  distanceToAudioSource,
  resolveAudioSpatialMix,
  type AudioRolloffModel,
  type AudioTransform
} from "../../src/index";
import { createMemoryAudioBackend } from "../../src/testing/index";

const point = (x: number, y = 0, z = 0): AudioTransform => ({ position: { x, y, z } });

describe("world-space audio source extent and attenuation", () => {
  const fall = {
    position: { x: 0, y: 0, z: 0 },
    sourceShape: {
      kind: "polyline" as const,
      radius: 2,
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 30 }
      ]
    }
  };
  it("uses the closest point along a waterfall, not its distant center", () => {
    expect(distanceToAudioSource({ x: 1, y: 29 }, fall)).toBe(0);
    expect(distanceToAudioSource({ x: 7, y: 15 }, fall)).toBeCloseTo(5);
    expect(distanceToAudioSource({ x: 0, y: 35 }, fall)).toBeCloseTo(3);
    expect(resolveAudioSpatialMix(point(1, 29), fall, { maxDistance: 60 }).gain).toBe(1);
  });

  it.each(["linear", "inverse", "exponential"] as AudioRolloffModel[])(
    "%s falloff is finite, near-to-far monotone, and tends to zero at range",
    (rolloff) => {
      const definition = { minDistance: 3, maxDistance: 80, rolloff };
      let previous = 1;
      for (let distance = 0; distance <= 82; distance += 0.125) {
        const mix = resolveAudioSpatialMix(point(distance + 2, 15), fall, definition);
        expect(Number.isFinite(mix.gain)).toBe(true);
        expect(mix.gain).toBeLessThanOrEqual(previous + 1e-10);
        previous = mix.gain;
      }
      expect(resolveAudioSpatialMix(point(4, 15), fall, definition).gain).toBe(1);
      expect(resolveAudioSpatialMix(point(42, 15), fall, definition).gain).toBeLessThan(0.6);
      expect(resolveAudioSpatialMix(point(81.9999, 15), fall, definition).gain).toBeLessThan(
        0.00001
      );
      expect(resolveAudioSpatialMix(point(82, 15), fall, definition).gain).toBe(0);
    }
  );

  it("keeps gain unchanged on rotation and pans in the listener's coordinate frame", () => {
    const source = point(10);
    const definition = { maxDistance: 20, rolloff: "linear" as const };
    const first = resolveAudioSpatialMix(point(0), source, definition);
    const reversed = resolveAudioSpatialMix(
      { ...point(0), forward: { x: 0, y: 0, z: 1 } },
      source,
      definition
    );
    expect(first.gain).toBe(reversed.gain);
    expect(first.pan).toBeCloseTo(0.5);
    expect(reversed.pan).toBeCloseTo(-0.5);
  });

  it("handles sphere interiors, duplicate vertices, and translated sources", () => {
    const sphere: AudioTransform = { ...point(10), sourceShape: { kind: "sphere", radius: 4 } };
    expect(distanceToAudioSource({ x: 7, y: 0 }, sphere)).toBe(0);
    expect(distanceToAudioSource({ x: 0, y: 0 }, sphere)).toBe(6);
    const translated = { ...fall, position: { x: 100, y: 50, z: -20 } };
    expect(distanceToAudioSource({ x: 105, y: 70, z: -20 }, translated)).toBe(3);
    const repeated: AudioTransform = {
      ...point(1),
      sourceShape: {
        kind: "polyline",
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 0 }
        ]
      }
    };
    expect(distanceToAudioSource({ x: 3, y: 0 }, repeated)).toBe(2);
    expect(() =>
      distanceToAudioSource(
        { x: 0, y: 0 },
        {
          ...point(0),
          sourceShape: { kind: "sphere", radius: -1 }
        }
      )
    ).toThrow();
  });

  it("uses the same extended geometry for runtime SFX distance culling and snapshots", () => {
    const backend = createMemoryAudioBackend();
    const audio = createGameAudio({
      backend,
      sfx: [{ id: "fall", backendObject: "fall", loop: true, spatial: { maxDistance: 5 } }]
    });
    audio.spatial.setListener({ id: "main", transform: point(1, 29) });
    const points = [
      { x: 0, y: 0 },
      { x: 0, y: 30 }
    ];
    audio.spatial.setEmitter({
      id: "waterfall",
      transform: { ...point(0), sourceShape: { kind: "polyline", points, radius: 2 } }
    });
    points[1]!.y = 0;
    expect(audio.sfx.play("fall", { emitterId: "waterfall" }).status).toBe("playing");
    audio.spatial.setListener({ id: "main", transform: point(20, 29) });
    expect(audio.sfx.play("fall", { emitterId: "waterfall" })).toEqual({
      status: "rejected",
      reason: "distance-culled"
    });
    audio.dispose();
  });
});
