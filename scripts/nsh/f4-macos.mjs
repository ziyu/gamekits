// The test package must declare exactly this private dataDir. Never open or mutate a user's real slots.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import {
  mkdirSync,
  mkdtempSync,
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  existsSync,
  chmodSync,
  readdirSync
} from "node:fs";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
const root = resolve(process.env.FIELD_EVIDENCE || ".nsh-cache/f4"),
  dataDir = resolve(process.env.NSH_F4_DATA_DIR || join(root, "isolated/Survey")),
  cli = process.env.ORCA_CLI_COMMAND || "orca",
  exe = resolve(".nsh-cache/out/macos/Survey.app/Contents/MacOS/Survey");
const config = JSON.parse(readFileSync(".nsh-cache/apps/macos/survey/nsh.json"));
assert.ok(dataDir.startsWith(root + "/isolated/") && config.dataDir === dataDir);
const files = join(dataDir, "field-instrument");
mkdirSync(files, { recursive: true });
const mode = process.argv[2] || "run",
  observed = [],
  shots = [];
let app;
const instances = () =>
  execFileSync("/bin/ps", ["-axo", "pid=,comm="], { encoding: "utf8" })
    .split("\n")
    .map((s) => s.trim().match(/^(\d+) (.+)$/))
    .filter((m) => m?.[2]?.trim() === exe)
    .map((m) => Number(m[1]));
const cmd = (args, opts = {}) =>
  JSON.parse(
    execFileSync(cli, ["computer", ...args, "--app", `pid:${app.pid}`, "--json"], {
      encoding: "utf8",
      timeout: 26000,
      ...opts
    })
  );
const tree = () => cmd(["get-app-state", "--no-screenshot"]).result.snapshot.treeText;
function index(label, role = "button") {
  const line = tree()
    .split("\n")
    .find(
      (l) =>
        l.trim().match(/^\d+ /) &&
        l.includes(` ${role} `) &&
        (role === "button" ? l.trim().endsWith(" " + label) : l.includes(label))
    );
  if (!line) throw Error(`Missing ${role} ${label}: ${tree()}`);
  return line.trim().split(" ")[0];
}
function click(label) {
  cmd(["click", "--element-index", index(label), "--no-screenshot"]);
}
function field(label, text) {
  for (let attempt = 0; attempt < 2; attempt++) {
    cmd(["click", "--element-index", index(label, "text field"), "--no-screenshot"]);
    cmd(["hotkey", "--key", "CmdOrCtrl+A", "--no-screenshot"]);
    cmd(["press-key", "--key", "BackSpace", "--no-screenshot"]);
    cmd(["type-text", "--text", text, "--no-screenshot"]);
    if (tree().includes(`Value: "${text}"`) || text.length > 64) return;
  }
}
function wait(label, ms = 10000) {
  const r = cmd(["wait", "--text", label, "--timeout", String(ms)]);
  if (!r.ok) throw Error(label);
}
const capture = (name) => {
  const r = cmd(["get-app-state"]),
    f = join(root, "mac-" + name + ".png");
  copyFileSync(r.result.screenshot.path, f);
  shots.push({ file: f, ms: performance.now() });
  return r.result.snapshot.treeText;
};
async function launch(tag) {
  const before = new Set(instances()),
    log = join(root, `mac-${tag}.log`);
  writeFileSync(log, "");
  const openArgs = tag === "first" ? ["-n"] : ["-g", "-n"];
  execFileSync("/usr/bin/open", [
    ...openArgs,
    "--stdout",
    log,
    "--stderr",
    log,
    resolve(".nsh-cache/out/macos/Survey.app")
  ]);
  const fresh = instances().filter((pid) => !before.has(pid));
  assert.equal(fresh.length, 1, "Identify only the newly launched app");
  app = { pid: fresh[0] };
  wait("工作台", 18000);
  await delay(250);
  click("工作台");
  try {
    wait("观测工作台", 2500);
  } catch {
    click("工作台");
    wait("观测工作台", 10000);
  }
}
async function stop() {
  if (app) {
    const p = app;
    app = undefined;
    process.kill(p.pid, "SIGKILL");
  }
}
const physical = (slot) => {
  const r = JSON.parse(readFileSync(join(files, slot + ".slot"), "utf8"));
  assert.equal(r.format, "gamekits.slot.v1");
  return JSON.parse(Buffer.from(r.data, "base64").toString("utf8"));
};
try {
  if (mode === "save") {
    for (const f of readdirSync(files)) {
      if (f.endsWith(".slot") || f.endsWith(".tmp") || f.endsWith(".save") || f.endsWith(".json")) {
        execFileSync("/bin/rm", ["-f", join(files, f)]);
      }
    }
    await launch("save-first");
    capture("studio");
    click("航行档案");
    click("写档");
    wait("已保存 A");
    const first = physical("A");
    click("调音台");
    click("总线音量");
    wait("65%");
    click("航行档案");
    click("写档");
    wait("已保存 A");
    const next = physical("A");
    assert.notEqual(
      first.payload.sections["field.instrument"].data.volume,
      next.payload.sections["field.instrument"].data.volume
    );
    observed.push({ first, next });
    capture("saved");
    await stop();
    await launch("cold");
    click("航行档案");
    click("读档");
    wait(`已读取 A · ${next.payload.runtime.clock.ticks} tick`);
    capture("cold");
    field("档位名", ".north");
    click("写档");
    wait("已保存 .north");
    click("档位列表");
    wait(".north、A");
    click("删档");
    wait("已删除 .north");
    assert.ok(!existsSync(join(files, ".north.slot")));
    click("返回观测");
    click("断开会话");
    wait("重新接入");
  } else if (mode === "run") {
    await launch("first");
    capture("studio");
    click("校准回放");
    execFileSync("/usr/bin/osascript", [
      "-e",
      `tell application "System Events" to set frontmost of first process whose unix id is ${app.pid} to true`
    ]);
    const waitLog = async (needle, ms = 32000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (readFileSync(join(root, "mac-first.log"), "utf8").includes(needle)) return;
        await delay(150);
      }
      throw Error(`Timeout waiting for log ${needle}`);
    };
    await waitLog('"label":"left"', 26000);
    capture("spatial");
    await waitLog('"label":"end"', 16000);
    capture("mix-end");
    const firstLines = readFileSync(join(root, "mac-first.log"), "utf8").split("\n");
    const samples = new Map();
    for (const line of firstLines) {
      const idx = line.indexOf("FIELD {");
      if (idx < 0) continue;
      const rec = JSON.parse(line.slice(idx + 6));
      if (rec.type === "sample") samples.set(rec.data.label, rec.data);
    }
    const peak = (name) => samples.get(name)?.device?.peak ?? [0, 0];
    assert.ok(peak("loop")[0] > 0.01 && peak("loop")[1] > 0.01, `loop peak: ${peak("loop")}`);
    assert.deepEqual(peak("pause"), [0, 0], `pause peak must be silent: ${peak("pause")}`);
    assert.ok(
      peak("resume")[0] > 0.01 && peak("resume")[1] > 0.01,
      `resume peak: ${peak("resume")}`
    );
    assert.equal(samples.get("burst")?.sfx?.deduplicated, 4, "sfx dedupe count");
    assert.equal(samples.get("burst")?.sfx?.rejected, 0, "sfx must not be rejected");
    assert.ok(
      (samples.get("burst")?.sfx?.stoppedForConcurrency ?? 0) >= 1,
      "sfx concurrency eviction"
    );
    assert.ok(
      (samples.get("duck")?.buses?.find((b) => b.id === "music")?.effectiveVolume ?? 1) < 0.2,
      "music must duck during dialogue"
    );
    assert.equal(
      samples.get("release")?.buses?.find((b) => b.id === "music")?.effectiveVolume,
      0.4,
      "music must release after dialogue"
    );
    assert.ok(
      peak("left")[0] > peak("left")[1] && peak("left")[1] > 0,
      `left pan: ${peak("left")}`
    );
    assert.ok(
      peak("right")[1] > peak("right")[0] && peak("right")[0] > 0,
      `right pan: ${peak("right")}`
    );
    assert.ok(
      peak("volume")[1] > 0.005 && peak("volume")[1] < peak("right")[1] * 0.75,
      `volume attenuation: vol=${peak("volume")} right=${peak("right")}`
    );
    assert.deepEqual(peak("mute"), [0, 0], `mute peak must be silent: ${peak("mute")}`);
    click("航行档案");
    click("写档");
    wait("已保存 A");
    const first = physical("A");
    click("调音台");
    click("总线音量");
    wait("65%");
    click("航行档案");
    click("写档");
    wait("已保存 A");
    const next = physical("A");
    assert.notEqual(
      first.payload.sections["field.instrument"].data.volume,
      next.payload.sections["field.instrument"].data.volume
    );
    observed.push({ first, next });
    capture("saved");
    await stop();
    await launch("cold");
    click("航行档案");
    click("读档");
    wait(`已读取 A · ${next.payload.runtime.clock.ticks} tick`);
    capture("cold");
    field("档位名", ".north");
    click("写档");
    wait("已保存 .north");
    click("档位列表");
    wait(".north、A");
    click("删档");
    wait("已删除 .north");
    assert.ok(!existsSync(join(files, ".north.slot")));
    click("返回观测");
    click("断开会话");
    wait("重新接入");
  } else if (mode === "import") {
    const raw = readFileSync(join(root, "web-envelope.json"), "utf8"),
      e = JSON.parse(raw);
    await launch("exchange");
    click("航行档案");
    field("档位名", e.slot.id);
    field("交换信封", raw);
    click("导入");
    wait("已导入");
    click("读档");
    wait(`已读取 ${e.slot.id} · ${e.payload.runtime.clock.ticks} tick`);
    assert.deepEqual(physical(e.slot.id), e);
    click("导出");
    wait("已导出");
    capture("import");
    click("调音台");
    click("总线音量");
    wait("25%");
    click("航行档案");
    click("写档");
    wait("已保存");
    click("导出");
    wait("已导出");
    const reverse = physical(e.slot.id);
    writeFileSync(join(root, "mac-envelope.json"), JSON.stringify(reverse));
    assert.equal(reverse.payload.sections["field.instrument"].data.volume, 0.25);
    observed.push({ received: e, returned: reverse });
  } else if (mode === "faults") {
    await launch("faults");
    click("航行档案");
    const original = physical("A");
    const legacy = structuredClone(original);
    legacy.slot.id = ".legacy";
    legacy.payload.sections["field.instrument"].version = "1";
    delete legacy.payload.sections["field.instrument"].data.volume;
    delete legacy.payload.sections["field.instrument"].data.muted;
    delete legacy.checksum;
    const bytes = Buffer.from(JSON.stringify(legacy));
    writeFileSync(join(files, ".legacy.save"), bytes);
    writeFileSync(join(files, ".legacy.json"), JSON.stringify(legacy.slot));
    field("档位名", ".legacy");
    click("读档");
    wait("已迁移");
    click("写档");
    wait("已保存 .legacy");
    assert.equal(physical(".legacy").payload.sections["field.instrument"].version, "2");
    click("删档");
    wait("已删除 .legacy");
    assert.ok(!readdirSync(files).some((f) => f.startsWith(".legacy.")));
    const old = readFileSync(join(files, "A.slot"));
    field("档位名", "A");
    chmodSync(files, 0o500);
    try {
      click("写档");
      await delay(300);
      observed.push({ permissionDenied: tree() });
      assert.deepEqual(readFileSync(join(files, "A.slot")), old);
      assert.ok(!readdirSync(files).some((f) => f.endsWith(".tmp")));
    } finally {
      chmodSync(files, 0o700);
    }
    click("读档");
    wait("已读取 A");
    // Commit-stage fault injection: writable directory allows sibling .tmp write + sync,
    // while uchg immutable flag blocks fs::rename(tmp, A.slot) with EPERM.
    execFileSync("/usr/bin/chflags", ["uchg", join(files, "A.slot")]);
    try {
      click("写档");
      await delay(300);
      observed.push({ commitFault: tree() });
      assert.deepEqual(readFileSync(join(files, "A.slot")), old);
      assert.ok(!readdirSync(files).some((f) => f.endsWith(".tmp")));
    } finally {
      execFileSync("/usr/bin/chflags", ["nouchg", join(files, "A.slot")]);
    }
    click("读档");
    wait("已读取 A");
    try {
      writeFileSync(join(files, ".bad.slot"), old.subarray(0, 12));
      field("档位名", ".bad");
      click("读档");
      await delay(200);
      observed.push({ corruption: tree() });
      field("档位名", "A");
      click("读档");
      wait("已读取 A");
    } finally {
      if (existsSync(join(files, ".bad.slot")))
        execFileSync("/bin/rm", ["-f", join(files, ".bad.slot")]);
    }
  }
  console.log({ mode, shots: shots.length, records: observed.length });
} finally {
  writeFileSync(join(root, `mac-${mode}.json`), JSON.stringify({ observed, shots }, null, 2));
  await stop();
}
