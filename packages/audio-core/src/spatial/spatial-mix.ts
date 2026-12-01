import type {
  AudioPoint,
  AudioSourceShape,
  AudioSpatialDefinition,
  AudioTransform
} from "./spatial-types";

type Vec3 = [number, number, number];
const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec3): number => Math.hypot(...a);
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];

function vec(point: AudioPoint): Vec3 {
  const value: Vec3 = [point.x, point.y, point.z ?? 0];
  if (!value.every(Number.isFinite)) throw new RangeError("Audio points must be finite");
  return value;
}

export function validateAudioSourceShape(shape: AudioSourceShape | undefined): void {
  if (shape === undefined) return;
  if (!Number.isFinite(shape.radius ?? 0) || (shape.radius ?? 0) < 0) {
    throw new RangeError("Audio source radius must be finite and non-negative");
  }
  if (shape.kind === "polyline") {
    if (!shape.points.length || shape.points.length > 4096) {
      throw new RangeError("Audio source polyline must contain 1 to 4096 points");
    }
    for (const point of shape.points) vec(point);
  } else if (shape.kind !== "sphere") {
    throw new RangeError("Unsupported audio source shape");
  }
}

/** Find the closest audible surface, including the interior of a volume.
 * All coordinates are world coordinates. Never use camera pixels, frustum
 * visibility, or perspective depth as a substitute for physical distance. */
function nearestSurface(listener: Vec3, source: AudioTransform): Vec3 {
  const origin = vec(source.position);
  const shape = source.sourceShape;
  validateAudioSourceShape(shape);
  let center = origin;
  if (shape?.kind === "polyline") {
    let previous: Vec3 | undefined;
    let nearest = Number.POSITIVE_INFINITY;
    for (const offset of shape.points) {
      const current = add(origin, vec(offset));
      let candidate = current;
      if (previous !== undefined) {
        const segment = sub(current, previous);
        const squared = dot(segment, segment);
        if (squared > 0) {
          const t = clamp(dot(sub(listener, previous), segment) / squared, 0, 1);
          candidate = add(previous, scale(segment, t));
        }
      }
      const distance = length(sub(candidate, listener));
      if (distance < nearest) {
        nearest = distance;
        center = candidate;
      }
      previous = current;
    }
  }
  const radius = shape?.radius ?? 0;
  const delta = sub(center, listener);
  const distance = length(delta);
  if (distance <= radius) return listener;
  return add(listener, scale(delta, (distance - radius) / distance));
}

export function distanceToAudioSource(listener: AudioPoint, source: AudioTransform): number {
  const position = vec(listener);
  return length(sub(nearestSurface(position, source), position));
}

export type AudioSpatialMix = {
  distance: number;
  gain: number;
  pan: number;
  nearestPosition: AudioPoint;
};

/** Distance attenuation with a near plateau and a continuous finite far fade.
 * Linear with factor 1 is the usual linear falloff. Inverse and exponential
 * curves are normalized at the audible boundary so a source never jumps to
 * silence on crossing maxDistance. The right axis follows listener orientation;
 * an omitted orientation preserves the conventional +X stereo direction. */
export function resolveAudioSpatialMix(
  listener: AudioTransform,
  source: AudioTransform,
  definition: AudioSpatialDefinition,
  basePan = 0
): AudioSpatialMix {
  const position = vec(listener.position);
  const nearest = nearestSurface(position, source);
  const delta = sub(nearest, position);
  const distance = length(delta);
  const min = definition.minDistance ?? 0;
  const max = definition.maxDistance;
  const factor = definition.rolloffFactor ?? 1;
  if (
    ![min, max, factor, basePan].every(Number.isFinite) ||
    min < 0 ||
    max <= 0 ||
    max < min ||
    factor <= 0
  ) {
    throw new RangeError("Invalid audio distance attenuation configuration");
  }
  let gain = 0;
  if (distance <= min && distance < max) gain = 1;
  else if (distance < max) {
    const range = max - min;
    const travel = distance - min;
    const t = travel / range;
    const reference = Math.max(1, min);
    switch (definition.rolloff ?? "inverse") {
      case "linear":
        gain = Math.pow(1 - t, factor);
        break;
      case "inverse": {
        const a = 1 / (1 + (factor * travel) / reference);
        const b = 1 / (1 + (factor * range) / reference);
        gain = 1 - b > 1e-12 ? (a - b) / (1 - b) : 1 - t;
        break;
      }
      case "exponential": {
        const a = -factor * Math.log1p(travel / reference);
        const b = -factor * Math.log1p(range / reference);
        const denominator = -Math.expm1(b);
        gain = denominator > 1e-12 ? (Math.exp(a) - Math.exp(b)) / denominator : 1 - t;
        break;
      }
    }
  }
  const forward = listener.forward === undefined ? [0, 0, -1] as Vec3 : vec(listener.forward);
  const up = listener.up === undefined ? [0, 1, 0] as Vec3 : vec(listener.up);
  const right = cross(forward, up);
  const rightLength = length(right);
  const lateral = rightLength > 1e-9 ? dot(delta, scale(right, 1 / rightLength)) : delta[0];
  return {
    distance,
    gain: clamp(gain, 0, 1),
    pan: clamp(basePan + lateral / max, -1, 1),
    nearestPosition: { x: nearest[0], y: nearest[1], z: nearest[2] }
  };
}
