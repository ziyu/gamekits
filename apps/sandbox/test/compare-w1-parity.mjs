#!/usr/bin/env node
/**
 * Extracts `GAMEKITS_W1_PARITY` JSON payloads from NSH Web and native test logs,
 * compares Tiny Camp & Character Controller Lab fixed-tick parity across targets,
 * and writes a machine-readable report to `.nsh-cache/w1/w1-parity-comparison.json`.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const webLogPath = resolve(process.argv[2] ?? ".nsh-cache/w1/web-test.log");
const nativeLogPath = resolve(
  process.argv[3] ?? `.nsh-cache/w1/${process.platform === "linux" ? "linux" : "macos"}-test.log`
);
const outPath = resolve(process.argv[4] ?? ".nsh-cache/w1/w1-parity-comparison.json");

function extractPayload(logPath) {
  const text = readFileSync(logPath, "utf8");
  const chunks = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/GAMEKITS_W1_PARITY\s+(\d+)\s+(.*)$/);
    if (m) chunks.set(Number(m[1]), m[2]);
  }
  let json = "";
  for (const [offset, part] of [...chunks].sort((a, b) => a[0] - b[0])) {
    assert.equal(
      offset,
      json.length,
      `${logPath}: gap at offset ${offset} (expected ${json.length})`
    );
    json += part;
  }
  if (!json) throw new Error(`Missing GAMEKITS_W1_PARITY output in ${logPath}`);
  return JSON.parse(json);
}

const TOLERANCE_NUMERIC = 0.003;
const DISCRETE_KEYS = new Set([
  "tick",
  "entities",
  "actors",
  "nodes",
  "tcaTraceCount",
  "gasTraceCount",
  "timelineCount",
  "filteredTimelineCount",
  "objectiveProgress",
  "savedTickBefore",
  "tickAfterAdvance",
  "tickAfterLoad",
  "tickAfterColdLoad",
  "slotsCount",
  "queryCount",
  "contacts",
  "courseCount",
  "traceCount",
  "coyoteMs",
  "jumpBufferMs",
  "diveMs",
  "recoveryMs",
  "staggerMs"
]);
const EXPECTED_PLATFORM_DIFF_KEYS = new Set([
  "saveStoreKind",
  "physicsImpl",
  "backend",
  "jsEngine"
]);

function compareTrees(webVal, nativeVal, path, stats) {
  const leafKey = path.split(".").at(-1) ?? "";
  if (EXPECTED_PLATFORM_DIFF_KEYS.has(leafKey)) {
    stats.platformSpecific.push({ path, web: webVal, native: nativeVal });
    return;
  }
  if (typeof webVal === "number" && typeof nativeVal === "number") {
    const diff = Math.abs(webVal - nativeVal);
    stats.numericCount += 1;
    stats.maxAbsDiff = Math.max(stats.maxAbsDiff, diff);
    const tol = DISCRETE_KEYS.has(leafKey) ? 0 : TOLERANCE_NUMERIC;
    if (!Number.isFinite(diff) || diff > tol) {
      stats.mismatches.push({ path, web: webVal, native: nativeVal, diff, tolerance: tol });
    }
    return;
  }
  if (webVal && nativeVal && typeof webVal === "object" && typeof nativeVal === "object") {
    if (Array.isArray(webVal) !== Array.isArray(nativeVal)) {
      stats.mismatches.push({ path, web: webVal, native: nativeVal, reason: "array-vs-object" });
      return;
    }
    if (Array.isArray(webVal)) {
      if (webVal.length !== nativeVal.length) {
        stats.mismatches.push({
          path: `${path}.length`,
          web: webVal.length,
          native: nativeVal.length
        });
        return;
      }
      for (let i = 0; i < webVal.length; i += 1) {
        compareTrees(webVal[i], nativeVal[i], `${path}[${i}]`, stats);
      }
      return;
    }
    const keys = new Set([...Object.keys(webVal), ...Object.keys(nativeVal)]);
    for (const k of keys) {
      compareTrees(webVal[k], nativeVal[k], path ? `${path}.${k}` : k, stats);
    }
    return;
  }
  stats.exactCount += 1;
  if (webVal !== nativeVal) {
    stats.mismatches.push({ path, web: webVal, native: nativeVal });
  }
}

const web = extractPayload(webLogPath);
const native = extractPayload(nativeLogPath);

const stats = {
  numericCount: 0,
  exactCount: 0,
  maxAbsDiff: 0,
  mismatches: [],
  platformSpecific: []
};

compareTrees(web, native, "", stats);

const summary = {
  passed: stats.mismatches.length === 0,
  toleranceNumeric: TOLERANCE_NUMERIC,
  webBackend: { backend: web.backend, jsEngine: web.jsEngine },
  nativeBackend: { backend: native.backend, jsEngine: native.jsEngine },
  numericComparisons: stats.numericCount,
  exactComparisons: stats.exactCount,
  maxAbsDiff: Number(stats.maxAbsDiff.toFixed(6)),
  mismatchCount: stats.mismatches.length,
  mismatches: stats.mismatches,
  platformSpecific: stats.platformSpecific,
  web,
  native
};

writeFileSync(outPath, JSON.stringify(summary, null, 2) + "\n");
console.log(
  JSON.stringify(
    {
      passed: summary.passed,
      numericComparisons: summary.numericComparisons,
      exactComparisons: summary.exactComparisons,
      maxAbsDiff: summary.maxAbsDiff,
      mismatchCount: summary.mismatchCount,
      platformSpecific: summary.platformSpecific,
      outPath
    },
    null,
    2
  )
);
if (!summary.passed) {
  console.error("Mismatches:", JSON.stringify(summary.mismatches, null, 2));
  process.exit(1);
}
