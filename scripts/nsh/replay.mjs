// Only portable application state crosses target boundaries.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { compareSandbox } from "./compare-sandbox.mjs";
const dir = resolve(process.env.RAPIER_EVIDENCE || ".nsh-cache/f3-rapier");
mkdirSync(dir, { recursive: true });
const [action = "run", extra, nativeTarget = "macos"] = process.argv.slice(2);
function execute(target, label, incoming, operation = "replay") {
  const app = operation === "replay" ? "probes" : "fixtures/nsh-conformance/sandbox";
  const args = ["scripts/nsh/build.mjs", app, target, "test", "-v"];
  if (target === "web")
    args.push(
      "--browser",
      process.env.NSH_BROWSER || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    );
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
  if (operation === "sandbox-physics") return result;
  writeFileSync(
    `${dir}/${label}.portable.json`,
    JSON.stringify(Object.fromEntries(result.runs.map((r) => [r.dim, r.snapshot])), null, 2) + "\n"
  );
  return result;
}
function load(label) {
  return JSON.parse(readFileSync(`${dir}/${label}.json`));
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
if (action === "sandbox") {
  if (extra === "compare") {
    const baseline = JSON.parse(
      readFileSync(
        new URL(
          "../../docs/implementation/sandbox-physics/unsealed-web-baseline.json",
          import.meta.url
        )
      )
    );
    const current = load("sandbox-web");
    assert.equal(current.seed, baseline.seed);
    for (const [section, expected] of Object.entries(baseline.results)) {
      const actual = current.results[section];
      // Adding early corruption rejection must not change even one trajectory or ID on this pinned Web runtime.
      if (section.startsWith("island-")) {
        const { rejected: _old, ...before } = expected;
        const { rejected: _new, ...after } = actual;
        assert.deepEqual(after, before, `Web baseline: ${section}`);
      } else assert.deepEqual(actual, expected, `Web baseline: ${section}`);
    }
    const summary = {
      ...compareSandbox(current, load(`sandbox-${nativeTarget}`)),
      frozenWebSections: Object.keys(baseline.results).length
    };
    writeFileSync(`${dir}/sandbox-comparison.json`, JSON.stringify(summary, null, 2) + "\n");
    console.log(summary);
    if (!summary.passed) process.exitCode = 1;
  } else if (["web", "macos", "linux"].includes(extra)) {
    const r = execute(extra, `sandbox-${extra}`, undefined, "sandbox-physics");
    console.log(
      Object.fromEntries(Object.entries(r.results).map(([k, v]) => [k, v.error ?? "executed"]))
    );
  } else throw Error("sandbox web|macos|linux|compare [native-target]");
} else if (action === "target") {
  const [target, label, incoming] = process.argv.slice(3);
  execute(target, label, incoming);
} else if (action === "run" || action === "compare") {
  const web = action === "run" ? execute("web", "web") : load("web");
  const native = action === "run" ? execute("macos", "macos", "web") : load(extra || "macos");
  const reverse = action === "run" ? execute("web", "web-return", "macos") : load("web-return");
  const summary = gate(web, native, reverse);
  console.log(summary);
  writeFileSync(
    `${dir}/comparison-${extra || "macos"}.json`,
    JSON.stringify(summary, null, 2) + "\n"
  );
} else
  throw Error("replay.mjs run | target <target> <label> [incoming-label] | compare [native-label]");
