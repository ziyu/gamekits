import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const [webLog, linuxLog, output] = process.argv.slice(2);
if (!webLog || !linuxLog || !output) {
  throw new Error(
    "Usage: node apps/sandbox/test/compare-w2-parity.mjs <web log> <Linux log> <summary JSON>"
  );
}

function readProbe(path) {
  let json = "";
  for (const match of readFileSync(path, "utf8").matchAll(/GAMEKITS_W2_PARITY (\d+) (.*)$/gm)) {
    assert.equal(Number(match[1]), json.length, `${path}: missing or repeated parity chunk`);
    json += match[2];
  }
  const probe = JSON.parse(json);
  assert.equal(probe.w2Parity, 1);
  assert.equal(probe.liveSlots, 0);
  return probe;
}

const web = readProbe(webLog);
const linux = readProbe(linuxLog);
const frozen = JSON.parse(
  readFileSync(
    new URL(
      "../../../docs/implementation/sandbox-physics/unsealed-web-baseline.json",
      import.meta.url
    ),
    "utf8"
  )
).results.combat;
const replay = JSON.parse(readFileSync(join(dirname(output), "sandbox-web.json"), "utf8")).results
  .combat;
const result = { numeric: 0, exact: 0, maxDifference: 0 };

function compare(a, b, path) {
  if (typeof a === "number" && typeof b === "number") {
    const delta = Math.abs(a - b);
    assert.ok(delta <= 1e-4, `${path}: ${a} vs ${b} (${delta})`);
    result.numeric += 1;
    result.maxDifference = Math.max(delta, result.maxDifference);
  } else if (a !== null && b !== null && typeof a === "object" && typeof b === "object") {
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), path);
    for (const key of Object.keys(a)) compare(a[key], b[key], `${path}.${key}`);
  } else {
    assert.equal(a, b, path);
    result.exact += 1;
  }
}

compare(web.deliveries, frozen, "production Web vs frozen Combat");
compare(replay, frozen, "Web fixture vs frozen Combat");
compare(linux, web, "production Linux vs Web");
const summary = {
  ...result,
  deliveries: web.deliveries.length,
  projectileTicks: web.inFlight.length,
  animatorSamples: web.animation.length,
  liveSlots: web.liveSlots
};
for (const [name, data] of Object.entries({ "web-app": web, "linux-app": linux })) {
  writeFileSync(join(dirname(output), `${name}.json`), JSON.stringify(data, null, 2) + "\n");
}
writeFileSync(output, JSON.stringify(summary, null, 2) + "\n");
console.log(summary);
