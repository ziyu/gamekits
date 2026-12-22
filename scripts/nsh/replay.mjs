// Only portable application state crosses target boundaries.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { dir, recordReplay, load } from "./record-replay.mjs";
const [action = "run", extra = process.platform === "linux" ? "linux" : "macos"] =
  process.argv.slice(2);
function execute(target, label, incoming) {
  const result = recordReplay("probes", target, label, incoming);
  writeFileSync(
    `${dir}/${label}.portable.json`,
    JSON.stringify(Object.fromEntries(result.runs.map((r) => [r.dim, r.snapshot])), null, 2) + "\n"
  );
  return result;
}
const tolerance = 1e-4;
function compare(a, b, path, metrics) {
  if (typeof a === "number" && typeof b === "number") {
    const d = Math.abs(a - b);
    assert.ok(Number.isFinite(d) && d <= tolerance, `${path}: ${a} != ${b} (${d})`);
    metrics.maxAbs = Math.max(metrics.maxAbs, d);
    metrics.numbers++;
    return;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    assert.equal(Array.isArray(a), Array.isArray(b), path);
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), path);
    for (const k of Object.keys(a)) compare(a[k], b[k], `${path}.${k}`, metrics);
    return;
  }
  assert.equal(a, b, path);
  metrics.discrete++;
}
function gate(web, native, reverse) {
  const m = { maxAbs: 0, numbers: 0, discrete: 0 };
  for (let i = 0; i < 2; i++) {
    const w = web.runs[i],
      n = native.runs[i],
      r = reverse.runs[i];
    assert.equal(w.dim, n.dim);
    assert.notEqual(w.checkpointBackend, n.checkpointBackend);
    assert.ok(w.checkpointBytes > 0 && n.checkpointBytes > 0);
    assert.deepEqual(n.loaded, w.snapshot, "Web → Native transfer");
    assert.deepEqual(r.loaded, n.snapshot, "Native → Web transfer");
    for (const [key, x, y] of [
      ["fixed", w.initial, n.initial],
      ["inputs", w.branch, n.branch],
      ["web-checkpoint", w.branch, w.restored],
      ["native-checkpoint", n.branch, n.restored],
      ["web-to-native-portable", w.continuous, n.portable],
      ["native-to-web-portable", n.continuous, r.portable]
    ])
      compare(x, y, `${n.dim}.${key}`, m);
    for (const f of [...n.initial, ...n.restored, ...n.portable])
      assert.ok(f.body.position.y >= 0, "CCD penetration");
    for (const row of n.bench) {
      assert.equal(row.bridgeCalls, 1);
      assert.equal(row.commandBytes, 20 * row.dynamicBodies);
      assert.ok(row.resultBytes >= 12 + 60 * row.bodies);
    }
  }
  for (const record of [web, native, reverse]) {
    assert.equal(record.resources.length, 40);
    for (const cycle of record.resources) {
      assert.deepEqual(cycle.released, [0, 0]);
      if (record === native) {
        assert.deepEqual(cycle.live, [1, 3, 4]);
        assert.deepEqual(cycle.after, [0, 0, 0]);
      }
    }
  }
  return {
    absoluteTolerance: tolerance,
    ...m,
    web: web.implementation,
    native: native.implementation,
    dimensions: ["2d", "3d"],
    cyclesPerDimension: 20
  };
}
if (action === "target") {
  const [target, label, incoming] = process.argv.slice(3);
  execute(target, label, incoming);
} else if (action === "run" || action === "compare") {
  const web = action === "run" ? execute("web", "web") : load("web");
  const native = action === "run" ? execute(extra, extra, "web") : load(extra);
  const reverse = action === "run" ? execute("web", "web-return", extra) : load("web-return");
  const summary = gate(web, native, reverse);
  console.log(summary);
  writeFileSync(`${dir}/comparison-${extra}.json`, JSON.stringify(summary, null, 2) + "\n");
} else
  throw Error(
    "replay.mjs run [native-target] | target <target> <label> [incoming-label] | compare [native-label]"
  );
