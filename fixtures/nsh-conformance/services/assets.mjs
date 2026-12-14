import { stageAudio } from "../../../scripts/nsh/audio-content.mjs";
import {
  AUDIO_LAB_ASSET_IDS,
  createAudioLabWaveBytes
} from "../../../apps/sandbox/src/scenes/audio-lab/audio-assets.ts";

export function stageAssets(stage) {
  const keys = ["quietRuins", "shotA", "shotB", "beacon", "scoutLine", "operatorLine"];
  stageAudio(
    stage,
    Object.fromEntries(keys.map((key) => [key, AUDIO_LAB_ASSET_IDS[key]])),
    createAudioLabWaveBytes
  );
  return { "survey-content": "./audio-content.ts" };
}
