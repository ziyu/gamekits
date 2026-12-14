import { copyFileSync } from "node:fs";
import { resolve } from "node:path";

export function stageAssets(stage) {
  copyFileSync(
    process.env.RAPIER_INCOMING || new URL("./incoming.json", import.meta.url),
    resolve(stage, "incoming.json")
  );
  return { "replay-data": "./incoming.json" };
}
