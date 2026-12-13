import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const [directory = ".nsh-cache/w3/aws"] = process.argv.slice(2);
const ids = ["AI", "Navigation", "Projectile"];
async function readReplay(filename) {
  const lines = (await readFile(resolve(directory, filename), "utf8")).split("\n");
  const result = {};
  for (const id of [...ids, "Blackglass"]) {
    let json = "";
    for (const line of lines) {
      const entry = line.match(new RegExp(`GAMEKITS_W3_PARITY ${id} (\\d+) (.*)$`));
      if (!entry) continue;
      if (Number(entry[1]) !== json.length)
        throw new Error(`${filename} ${id}: missing replay chunk at ${json.length}`);
      json += entry[2];
    }
    if (json) result[id] = JSON.parse(json);
  }
  return result;
}

const timing = new Set([
  "prepareMs",
  "bakeMs",
  "openMs",
  "planningMs",
  "spawnMs",
  "averageStepMs",
  "p95StepMs",
  "peakStepMs",
  "stressTickWallMs",
  "withinBudget",
  "coldStartMs",
  "averageSimulationMs",
  "p95SimulationMs",
  "peakSimulationMs"
]);
function compare(left, right) {
  const summary = {
    numeric: 0,
    discrete: 0,
    maxNumericDelta: 0,
    numericDifferences: 0,
    discreteDifferences: 0,
    examples: []
  };
  function walk(a, b, path) {
    if (typeof a === "number" && typeof b === "number") {
      summary.numeric++;
      const delta = Math.abs(a - b);
      summary.maxNumericDelta = Math.max(summary.maxNumericDelta, delta);
      if (delta === 0) return;
      summary.numericDifferences++;
    } else if (a && b && typeof a === "object" && typeof b === "object") {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!timing.has(key)) walk(a[key], b[key], `${path}/${key}`);
      }
      return;
    } else {
      summary.discrete++;
      if (a === b) return;
      summary.discreteDifferences++;
    }
    if (summary.examples.length < 30) summary.examples.push({ path, left: a, right: b });
  }
  walk(left, right, "");
  return summary;
}

const frozen = JSON.parse(await readFile(resolve(directory, "frozen-replay.json"), "utf8"));
const web = await readReplay("web-replay.log");
const linux = await readReplay("linux-replay.log");
await writeFile(resolve(directory, "web-replay.json"), JSON.stringify(web, null, 2) + "\n");
await writeFile(resolve(directory, "linux-replay.json"), JSON.stringify(linux, null, 2) + "\n");
const comparison = {};
for (const [name, a, b] of [
  ["frozenToWeb", frozen, web],
  ["webToLinux", web, linux]
]) {
  comparison[name] = {};
  for (const id of ids) {
    if (!a[id] || a[id].error || !b[id] || b[id].error) {
      comparison[name][id] = { error: `Missing ${id} result` };
      process.exitCode = 1;
      continue;
    }
    comparison[name][id] =
      id === "Projectile" ? compare(a[id].result, b[id].result) : compare(a[id], b[id]);
  }
  if (a.Blackglass && b.Blackglass)
    comparison[name].Blackglass = compare(a.Blackglass, b.Blackglass);
}
await writeFile(resolve(directory, "comparison.json"), JSON.stringify(comparison, null, 2) + "\n");
for (const [name, cases] of Object.entries(comparison)) {
  for (const [id, { examples: _examples, ...summary }] of Object.entries(cases))
    console.log(name, id, summary);
}
