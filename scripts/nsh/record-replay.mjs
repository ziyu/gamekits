import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
export const dir = resolve(process.env.RAPIER_EVIDENCE || ".nsh-cache/f3-rapier");
mkdirSync(dir, { recursive: true });
export function recordReplay(app, target, label, incoming) {
  const args = ["scripts/nsh/build.mjs", app, target, "test", "-v"];
  if (target === "web" && process.env.NSH_BROWSER) args.push("--browser", process.env.NSH_BROWSER);
  if (target === "ios-simulator" && process.env.SIMULATOR_UDID)
    args.push("--device", process.env.SIMULATOR_UDID);
  const env = { ...process.env };
  if (incoming) env.RAPIER_INCOMING = resolve(dir, incoming + ".portable.json");
  const p = spawnSync(process.execPath, args, { encoding: "utf8", maxBuffer: 32 << 20, env }),
    log = p.stdout + "\n" + p.stderr;
  writeFileSync(`${dir}/${label}.log`, log);
  if (p.status !== 0) throw Error(`${label} failed: ${log.slice(-1800)}`);
  const chunks = new Map();
  for (const line of log.split(/\r?\n/)) {
    const m = line.match(/GAMEKITS_RAPIER (\d+) (.*)$/);
    if (m) chunks.set(+m[1], m[2]);
  }
  let json = "";
  for (const [offset, part] of [...chunks].sort((a, b) => a[0] - b[0])) {
    assert.equal(offset, json.length, "missing replay output");
    json += part;
  }
  if (!json) throw Error(`Missing app VM replay in ${dir}/${label}.log`);
  const result = JSON.parse(json);
  writeFileSync(`${dir}/${label}.json`, JSON.stringify(result, null, 2) + "\n");
  return result;
}
export function load(label) {
  return JSON.parse(readFileSync(`${dir}/${label}.json`));
}
