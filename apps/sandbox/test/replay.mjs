import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dir, recordReplay, load } from "../../../scripts/nsh/record-replay.mjs";
import { compareSandbox } from "./physics/compare-sandbox.mjs";
const [extra, nativeTarget = process.platform === "linux" ? "linux" : "macos"] =
  process.argv.slice(2);
if (extra === "compare") {
  const baseline = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/implementation/sandbox-physics/unsealed-web-baseline.json",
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
  const r = recordReplay("apps/sandbox/test/physics", extra, `sandbox-${extra}`);
  console.log(
    Object.fromEntries(Object.entries(r.results).map(([k, v]) => [k, v.error ?? "executed"]))
  );
} else throw Error("apps/sandbox/test/replay.mjs web|macos|linux|compare [native-target]");
