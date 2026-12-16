import type { AssetAnimationManifest, AssetDefinition } from "@gamekits/asset";

export type WgpuSpriteUv = readonly [number, number, number, number];

export type WgpuSpritesheet = {
  frame(clipId: string, timeMs: number): WgpuSpriteUv;
  seekTime(clipId: string, progress: number): number;
};

export function compileWgpuSpritesheet(
  asset: AssetDefinition,
  width: number,
  height: number
): WgpuSpritesheet {
  const frame = asset.frame;
  if (asset.type !== "spritesheet" || !frame)
    throw new Error(`Missing spritesheet frame configuration: ${asset.id}`);
  const margin = frame.margin ?? 0;
  const spacing = frame.spacing ?? 0;
  const cols = Math.floor((width - 2 * margin + spacing) / (frame.width + spacing));
  const rows = Math.floor((height - 2 * margin + spacing) / (frame.height + spacing));
  if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols < 1 || rows < 1) {
    throw new Error(`Invalid spritesheet dimensions: ${asset.id}`);
  }
  const clips = new Map<
    string,
    { animation: AssetAnimationManifest; uv: WgpuSpriteUv[]; msPerFrame: number }
  >();
  for (const animation of asset.animations ?? []) {
    const frames = animation.frames;
    const indices = Array.isArray(frames)
      ? frames
      : Array.from({ length: frames.end - frames.start + 1 }, (_, index) => frames.start + index);
    const uv = indices.map((index): WgpuSpriteUv => {
      if (
        typeof index !== "number" ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= cols * rows
      ) {
        throw new Error(`Invalid spritesheet frame ${index} in ${asset.id}:${animation.id}`);
      }
      const x = margin + (index % cols) * (frame.width + spacing);
      const y = margin + Math.floor(index / cols) * (frame.height + spacing);
      return [
        (x + 0.5) / width,
        (y + 0.5) / height,
        (x + frame.width - 0.5) / width,
        (y + frame.height - 0.5) / height
      ];
    });
    const msPerFrame =
      animation.durationMs === undefined
        ? 1000 / (animation.frameRate ?? 24)
        : animation.durationMs / uv.length;
    clips.set(animation.id, { animation, uv, msPerFrame });
  }
  function requireClip(clipId: string) {
    const clip = clips.get(clipId);
    if (!clip || clip.uv.length === 0)
      throw new Error(`Unknown spritesheet clip: ${asset.id}:${clipId}`);
    return clip;
  }
  return {
    frame(clipId, timeMs) {
      const { animation, uv, msPerFrame } = requireClip(clipId);
      const last = uv.length - 1;
      const length = animation.yoyo && last > 0 ? last * 2 : uv.length;
      const tick = Math.max(0, Math.floor(timeMs / msPerFrame));
      const repeat = animation.repeat ?? 0;
      const step = repeat < 0 ? tick % length : Math.min(tick, length * (repeat + 1) - 1) % length;
      return uv[step <= last ? step : length - step]!;
    },
    seekTime(clipId, progress) {
      const { uv, msPerFrame } = requireClip(clipId);
      return Math.round(Math.min(1, Math.max(0, progress)) * (uv.length - 1)) * msPerFrame;
    }
  };
}
