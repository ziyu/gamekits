import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUDIO_LAB_ASSET_IDS as ids,
  createAudioLabWaveBytes
} from "../../apps/sandbox/src/scenes/audio-lab/audio-assets.ts";
// Offline authoring only. Both runtime backends consume these exact packaged samples.
export function stageAudio(
  stage,
  keys = ["quietRuins", "shotA", "shotB", "beacon", "scoutLine", "operatorLine"]
) {
  const rows = [],
    imports = [];
  mkdirSync(join(stage, "audio"), { recursive: true });
  for (const key of keys) {
    const id = ids[key],
      bytes = createAudioLabWaveBytes(id),
      file = `audio/${key}.wav`,
      hash = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(stage, file), bytes);
    imports.push(`import ${key} from './${file}';`);
    rows.push(`{id:${JSON.stringify(id)},url:${key},sha256:'${hash}',bytes:${bytes.length}}`);
  }
  writeFileSync(
    join(stage, "audio-content.ts"),
    imports.join("\n") + "\nexport const content=[" + rows.join(",\n") + "];\n"
  );
}
