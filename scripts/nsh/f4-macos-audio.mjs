// Runs fixtures/nsh-conformance/services/f4.test.tsx inside the compiled macOS NSH host
// against the real CoreAudio default output device (cpal + Kira) and isolated dataDir,
// then strictly asserts every F4 audio and save metric from the emitted FIELD telemetry.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const cache = resolve(".nsh-cache");
const root = resolve(process.env.FIELD_EVIDENCE || ".nsh-cache/f4");
const stage = join(cache, "apps/macos/survey");
const dataDir = resolve(process.env.NSH_F4_DATA_DIR || join(root, "isolated/Survey"));
mkdirSync(root, { recursive: true });
mkdirSync(join(dataDir, "field-instrument"), { recursive: true });

// Ensure stage is up to date with isolated dataDir
const stageRes = spawnSync(
  process.execPath,
  ["scripts/nsh/build.mjs", "survey", "macos", "stage"],
  {
    encoding: "utf8",
    env: { ...process.env, NSH_F4_DATA_DIR: dataDir }
  }
);
if (stageRes.status !== 0) {
  throw Error(`Stage failed:\n${stageRes.stdout}\n${stageRes.stderr}`);
}

copyFileSync("fixtures/nsh-conformance/services/f4.test.tsx", join(stage, "f4.test.tsx"));

const bin = process.env.NSH_BIN || resolve(cache, "release/nsh/bin/nsh");
const rust = resolve(cache, "rustup/toolchains/1.97.0-aarch64-apple-darwin/bin");
const env = {
  ...process.env,
  NSH_HOME: resolve(cache, "home"),
  NSH_CACHE: resolve(cache, "cli-cache"),
  CARGO_TARGET_DIR: resolve(cache, "target"),
  CARGO_HOME: resolve(cache, "cargo"),
  CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || "3",
  RAYON_NUM_THREADS: process.env.RAYON_NUM_THREADS || "3",
  CARGO_PROFILE_RUNNER_STRIP: "none",
  CARGO_PROFILE_RUNNER_LTO: "off",
  CARGO_PROFILE_RUNNER_CODEGEN_UNITS: "16",
  CARGO_PROFILE_RUNNER_OPT_LEVEL: "1"
};
if (existsSync(rust)) env.PATH = `${rust}:${env.PATH}`;
const modeArgs = process.argv.includes("--windowed")
  ? ["test", "f4.test.tsx", "--target", "macos", "--foreground", "-v"]
  : ["test", "f4.test.tsx", "-v"];
const run = spawnSync(bin, modeArgs, {
  cwd: stage,
  env,
  encoding: "utf8",
  maxBuffer: 32 << 20
});
const combined = `${run.stdout || ""}\n${run.stderr || ""}`;
writeFileSync(join(root, "mac-audio-device.log"), combined);
if (run.status !== 0) {
  throw Error(`nsh test f4.test.tsx failed (code ${run.status}):\n${combined.slice(-2400)}`);
}

const records = [];
const samples = new Map();
for (const line of combined.split(/\r?\n/)) {
  const idx = line.indexOf("FIELD {");
  if (idx < 0) continue;
  try {
    const rec = JSON.parse(line.slice(idx + 6));
    records.push(rec);
    if (rec.type === "sample" && !samples.has(rec.data.label)) {
      samples.set(rec.data.label, rec.data);
    }
  } catch {}
}

const unlocked = records.find((r) => r.type === "unlocked")?.data;
assert.ok(unlocked, "missing unlocked record");
assert.equal(unlocked.engine, "kira/0.12.6");
assert.ok(unlocked.sampleRate >= 44100, `unexpected sampleRate: ${unlocked.sampleRate}`);
assert.ok(unlocked.channels >= 2, `unexpected channels: ${unlocked.channels}`);
assert.ok(typeof unlocked.device === "string" && unlocked.device.length > 0, "missing device name");

const peak = (name) => samples.get(name)?.device?.peak ?? [0, 0];
assert.ok(peak("loop")[0] > 0.01 && peak("loop")[1] > 0.01, `loop peak: ${peak("loop")}`);
assert.ok((samples.get("loop")?.device?.wraps ?? 0) >= 1, "expected music loop wrap");
assert.deepEqual(peak("pause"), [0, 0], `pause peak must be silent: ${peak("pause")}`);
assert.ok(peak("resume")[0] > 0.01 && peak("resume")[1] > 0.01, `resume peak: ${peak("resume")}`);
assert.equal(samples.get("burst")?.sfx?.deduplicated, 4, "sfx dedupe count");
assert.equal(samples.get("burst")?.sfx?.rejected, 0, "sfx rejected count");
assert.ok((samples.get("burst")?.sfx?.stoppedForConcurrency ?? 0) >= 1, "sfx concurrency eviction");
assert.ok(
  (samples.get("duck")?.buses?.find((b) => b.id === "music")?.effectiveVolume ?? 1) < 0.2,
  "music must duck during dialogue"
);
assert.equal(
  samples.get("release")?.buses?.find((b) => b.id === "music")?.effectiveVolume,
  0.4,
  "music must release after dialogue"
);
assert.ok(peak("left")[0] > peak("left")[1] && peak("left")[1] > 0, `left pan: ${peak("left")}`);
assert.ok(
  peak("right")[1] > peak("right")[0] && peak("right")[0] > 0,
  `right pan: ${peak("right")}`
);
assert.ok(
  peak("volume")[1] > 0.005 && peak("volume")[1] < peak("right")[1] * 0.75,
  `volume attenuation: vol=${peak("volume")} right=${peak("right")}`
);
assert.deepEqual(peak("mute"), [0, 0], `mute peak must be silent: ${peak("mute")}`);

const endDevice = samples.get("end")?.device;
assert.ok((endDevice?.callbacks ?? 0) > 200, `callbacks too low: ${endDevice?.callbacks}`);
assert.ok((endDevice?.frames ?? 0) > 200_000, `frames too low: ${endDevice?.frames}`);

const released = records.filter((r) => r.type === "released");
assert.ok(released.length >= 1, "expected asset release record");
assert.equal(released.at(-1).data.assets.residentAssets, 0);

const summary = {
  device: unlocked.device,
  engine: unlocked.engine,
  sampleRate: unlocked.sampleRate,
  channels: unlocked.channels,
  callbacks: endDevice.callbacks,
  frames: endDevice.frames,
  wraps: endDevice.wraps,
  peaks: Object.fromEntries(
    [
      "loop",
      "pause",
      "resume",
      "burst",
      "duck",
      "release",
      "interrupt",
      "left",
      "right",
      "volume",
      "mute",
      "end"
    ].map((k) => [k, peak(k).map((n) => +n.toFixed(4))])
  ),
  sfx: samples.get("burst")?.sfx,
  duckMusicBus: samples.get("duck")?.buses?.find((b) => b.id === "music")?.effectiveVolume,
  releaseMusicBus: samples.get("release")?.buses?.find((b) => b.id === "music")?.effectiveVolume,
  records: records.length
};
writeFileSync(join(root, "mac-audio-device.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
