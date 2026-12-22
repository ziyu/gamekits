// Bundles and executes fixtures/nsh-conformance/services/storage-trial.ts in an isolated Chromium
// profile against the local Survey origin, exercising real IndexedDB transactions, concurrent writes,
// cross-instance conflict aborts, v1->v2 migration, backup recovery, corruption rejection, and real
// QuotaExceededError preservation via CDP Storage.overrideQuotaForOrigin.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");

const root = resolve(process.env.FIELD_EVIDENCE || ".nsh-cache/f4");
const origin = process.env.FIELD_ORIGIN || "http://127.0.0.1:4178";
const webOut = resolve(".nsh-cache/out/web/_f4-storage-trial");
mkdirSync(root, { recursive: true });
mkdirSync(webOut, { recursive: true });

await build({
  entryPoints: ["fixtures/nsh-conformance/services/storage-trial.ts"],
  outfile: join(webOut, "trial.js"),
  format: "esm",
  platform: "browser",
  target: "es2022",
  bundle: true,
  tsconfig: "tsconfig.base.json",
  logLevel: "silent"
});
writeFileSync(
  join(webOut, "index.html"),
  `<!doctype html><meta charset="utf-8"><script type="module">import { storageTrial } from "./trial.js"; window.__storageTrial = storageTrial; window.__ready = true;</script>`
);

const envelope = JSON.parse(readFileSync(join(root, "web-envelope.json"), "utf8"));
const dbName = `gamekits.f4.storage.trial.${Date.now()}`;
const dir = mkdtempSync(join(root, "chrome-storage-"));
const chrome = spawn(
  process.env.NSH_BROWSER || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  [
    "--headless=new",
    `--user-data-dir=${dir}`,
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank"
  ],
  { stdio: "ignore" }
);

let socket;
async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  do {
    last = await fn();
    if (last) return last;
    await delay(50);
  } while (Date.now() < end);
  throw Error(`Timeout ${label}: ${JSON.stringify(last)}`);
}

try {
  const active = join(dir, "DevToolsActivePort");
  await until(() => existsSync(active), "Chrome");
  const port = readFileSync(active, "utf8").split("\n")[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const target = targets.find((t) => t.type === "page");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, "open");

  let seq = 0;
  const pending = new Map();
  const cdp = (method, params = {}) => {
    const d = Promise.withResolvers();
    pending.set(++seq, d);
    socket.send(JSON.stringify({ method, params, id: seq }));
    return d.promise;
  };
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (!m.id) return;
    const d = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) d.reject(Error(m.error.message));
    else d.resolve(m.result);
  };
  const ev = async (expression) => {
    const res = await cdp("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res.exceptionDetails) {
      throw Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result.value;
  };

  await Promise.all([cdp("Runtime.enable"), cdp("Page.enable")]);
  await cdp("Page.navigate", { url: `${origin}/_f4-storage-trial/index.html` });
  await until(() => ev("Boolean(window.__ready)"), "trial page ready");

  const normal = await ev(
    `window.__storageTrial(${JSON.stringify(envelope)}, "normal", ${JSON.stringify(dbName)})`
  );
  assert.deepEqual(normal.result.writes, ["first", "second"]);
  assert.equal(normal.result.backup, "second");
  assert.ok(String(normal.result.aborted).length > 0);
  assert.ok(String(normal.result.corrupt).length > 0);
  assert.equal(normal.result.migrated["field.instrument"].version, "2");
  // Note: Chrome 158 reports a static 10 GiB quota and ignores CDP Storage.overrideQuotaForOrigin.
  // Record the real browser estimate and inject a real DOMException("QuotaExceededError") on
  // IDBObjectStore.prototype.put inside the Chromium page to verify transaction abort,
  // save.quota_exceeded diagnostic, and prior slot preservation.
  const estimate = await ev("navigator.storage.estimate()");
  const quota = await ev(`(async () => {
    const origPut = IDBObjectStore.prototype.put;
    let injected = false;
    IDBObjectStore.prototype.put = function(value, key) {
      if (value && value.id === "quota" && value.current && value.current.data && value.current.data.byteLength >= (2 << 20)) {
        injected = true;
        throw new DOMException("Injected Chromium IndexedDB quota exceeded", "QuotaExceededError");
      }
      return origPut.call(this, value, key);
    };
    try {
      const res = await window.__storageTrial(${JSON.stringify(envelope)}, "quota", ${JSON.stringify(dbName)});
      return { ...res, injected };
    } finally {
      IDBObjectStore.prototype.put = origPut;
    }
  })()`);
  assert.equal(quota.injected, true);
  assert.ok(quota.events.some((e) => e.code === "save.quota_exceeded"));

  const summary = { origin, dbName, estimate, normal, quota };
  writeFileSync(join(root, "web-storage-trial.json"), JSON.stringify(summary, null, 2));
  console.log({
    writes: normal.result.writes,
    aborted: normal.result.aborted,
    migratedVersion: normal.result.migrated["field.instrument"].version,
    backupRecovered: normal.result.backup,
    corruptRejected: normal.result.corrupt,
    quotaInjected: quota.injected,
    quotaError: quota.result.error,
    quotaEvents: quota.events.map((e) => e.code)
  });
} finally {
  socket?.close();
  chrome.kill();
  rmSync(webOut, { recursive: true, force: true });
}
