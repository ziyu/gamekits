import { stageAudio } from "../../../scripts/nsh/audio-content.mjs";
import { clips } from "./audio.ts";

// Fixed duration and channel layout are part of the device calibration contract.
const signals = {
  [clips.quietRuins]: [12, 220, 2],
  [clips.shotA]: [0.26, 620, 1],
  [clips.shotB]: [0.29, 510, 1],
  [clips.beacon]: [1.6, 420, 1],
  [clips.scoutLine]: [2.6, 132, 1],
  [clips.operatorLine]: [3, 104, 1]
};
export function fieldWave(id) {
  const [duration, hz, channels] = signals[id];
  const rate = 32000,
    frames = Math.round(duration * rate),
    dataSize = frames * channels * 2;
  const bytes = Buffer.alloc(44 + dataSize);
  bytes.write("RIFF");
  bytes.writeUInt32LE(36 + dataSize, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * channels * 2, 28);
  bytes.writeUInt16LE(channels * 2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < frames; i++) {
    const t = i / rate;
    const gain =
      duration < 1
        ? Math.exp((-7 * t) / duration)
        : duration === 12
          ? 0.55
          : 0.65 + 0.35 * Math.sin(2 * Math.PI * t * 5);
    for (let ch = 0; ch < channels; ch++) {
      const tone = Math.sin(2 * Math.PI * t * (hz + ch * 55));
      bytes.writeInt16LE(Math.round(tone * gain * 18000), 44 + 2 * (i * channels + ch));
    }
  }
  return bytes;
}
export function stageAssets(stage) {
  stageAudio(stage, clips, fieldWave);
  return { "survey-content": "./audio-content.ts" };
}
