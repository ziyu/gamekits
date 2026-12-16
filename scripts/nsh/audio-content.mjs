import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// Offline authoring only. Both backends consume the packaged samples.
export function stageAudio(stage, ids, createWaveBytes) {
  const rows = [],
    imports = [];
  mkdirSync(join(stage, "audio"), { recursive: true });
  for (const key of Object.keys(ids)) {
    const id = ids[key],
      bytes = createWaveBytes(id),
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
