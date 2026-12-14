import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import manifest from "./src/scenes/ai-lab/art/manifest.json" with { type: "json" };
import pins from "../../scripts/nsh/pins.json" with { type: "json" };
import { stageAudio } from "../../scripts/nsh/audio-content.mjs";
import {
  AUDIO_LAB_ASSET_IDS,
  createAudioLabWaveBytes
} from "./src/scenes/audio-lab/audio-assets.ts";

export function stageAssets(stage, source) {
  stageAudio(stage, AUDIO_LAB_ASSET_IDS, createAudioLabWaveBytes);
  if (manifest.source !== pins.gamekits)
    throw new Error("AI Lab art source differs from the frozen Web pin");
  const directory = resolve(stage, "ai-art");
  mkdirSync(directory, { recursive: true });
  const imports = [];
  const textures = [];
  for (const [filename, sha256] of Object.entries(manifest.files)) {
    if (!/^[a-z-]+\.png$/.test(filename)) throw new Error(`Invalid AI Lab texture: ${filename}`);
    const bytes = readFileSync(resolve(source, "src/scenes/ai-lab/art", filename));
    if (createHash("sha256").update(bytes).digest("hex") !== sha256) {
      throw new Error(`AI Lab texture hash differs from manifest: ${filename}`);
    }
    const id = `image${imports.length}`;
    imports.push(`import ${id} from "./ai-art/${filename}";`);
    textures.push(`${JSON.stringify(filename.slice(0, -4))}: ${id}`);
    writeFileSync(resolve(directory, filename), bytes);
  }
  writeFileSync(
    resolve(stage, "ai-art.ts"),
    `${imports.join("\n")}\nexport const textures = {${textures.join(", ")}};\n`
  );
  return { "sandbox-ai-art": "./ai-art.ts", "sandbox-audio-content": "./audio-content.ts" };
}
