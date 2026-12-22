// Owns a temporary Chromium profile and its CDP socket. Operates visible buttons and inputs;
// never modifies the running application to simulate a successful interaction.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
const root = resolve(process.env.FIELD_EVIDENCE || ".nsh-cache/f4"),
  url = process.env.FIELD_URL || "http://127.0.0.1:4178/Survey/",
  mode = process.argv[2] || "run";
mkdirSync(root, { recursive: true });
const dir = mkdtempSync(join(root, "chrome-")),
  chrome = spawn(
    process.env.NSH_BROWSER || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    [
      `--user-data-dir=${dir}`,
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=960,720",
      "about:blank"
    ],
    { stdio: "ignore" }
  );
let socket;
const records = [],
  errors = [],
  shots = [];
const started = performance.now();
let capture = false,
  ready = false;
async function until(fn, label, ms = 12000) {
  const end = Date.now() + ms;
  let x;
  do {
    try {
      if ((x = await fn())) return x;
    } catch (e) {
      x = String(e);
    }
    await delay(80);
  } while (Date.now() < end);
  throw Error(`Timeout ${label}: ${JSON.stringify(x)}`);
}
try {
  const active = join(dir, "DevToolsActivePort");
  await until(() => existsSync(active), "Chrome");
  const port = readFileSync(active, "utf8").split("\n")[0],
    http = `http://127.0.0.1:${port}`,
    target = (await (await fetch(http + "/json/list")).json()).find((t) => t.type === "page");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, "open");
  let n = 0;
  const pending = new Map();
  const cdp = (method, params = {}) => {
    const d = Promise.withResolvers();
    pending.set(++n, d);
    socket.send(JSON.stringify({ method, params, id: n }));
    return d.promise;
  };
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const d = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) d.reject(Error(m.error.message));
      else d.resolve(m.result);
      return;
    }
    if (m.method === "Runtime.consoleAPICalled") {
      const a = m.params.args.map((v) => v.value ?? v.description);
      const line = a.join(" "),
        i = line.indexOf("FIELD {");
      if (i >= 0 && a[0] !== "FIELD") {
        try {
          records.push(JSON.parse(line.slice(i + 6)));
        } catch {}
      }
      if (m.params.type === "warning" || (records.length === 0 && a[0] !== "FIELD"))
        console.log("browser", ...a.map((x) => String(x).slice(0, 250)));
      if (a[0] === "FIELD") {
        try {
          records.push(JSON.parse(a[1]));
        } catch {}
      } else if (m.params.type === "error") errors.push(a);
    }
    if (m.method === "Runtime.exceptionThrown")
      errors.push(
        m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text
      );
  };
  await Promise.all([
    cdp("Runtime.enable"),
    cdp("Page.enable"),
    cdp("Emulation.setFocusEmulationEnabled", { enabled: true })
  ]);
  await cdp("Page.bringToFront");
  const ev = async (expression) => {
    const x = await cdp("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (x.exceptionDetails) throw Error(x.exceptionDetails.text);
    return x.result.value;
  };
  const text = () => ev("document.body.innerText");
  const waitText = (str, ms) =>
    until(
      async () => {
        const body = await text();
        return body.includes(str) ? true : false;
      },
      str,
      ms
    ).catch(async (err) => {
      const body = await text().catch(() => "");
      throw Error(`${err.message}\nBODY: ${body.slice(0, 600)}`);
    });
  const snap = async (name) => {
    const f = join(root, "web-" + name + ".png");
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    writeFileSync(f, Buffer.from(r.data, "base64"));
    return f;
  };
  async function click(label) {
    const pos = await until(
      () =>
        ev(
          `(() => {
            const label = ${JSON.stringify(label)};
            for (const e of document.querySelectorAll('[role=button],button')) {
              if (e.getAttribute('aria-label') !== label && e.textContent.trim() !== label) continue;
              // A dialog can pass hit testing while it is still sliding into place.
              for (let node = e; node; node = node.parentElement) {
                if (node.getAnimations().some(a => a.playState === 'running')) return;
              }
              const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
              if (r.width && r.height && e.contains(document.elementFromPoint(x, y))) return { x, y };
            }
          })()`
        ),
      label,
      3500
    );
    for (const type of ["mousePressed", "mouseReleased"])
      await cdp("Input.dispatchMouseEvent", { type, ...pos, button: "left", clickCount: 1 });
  }
  async function fill(label, val) {
    const xy = await until(
      () =>
        ev(
          `(()=>{const e=[...document.querySelectorAll('input,textarea')].find(e=>e.getAttribute('aria-label')===${JSON.stringify(label)}&&e.offsetWidth);if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`
        ),
      `input:${label}`,
      5000
    );
    for (const type of ["mousePressed", "mouseReleased"])
      await cdp("Input.dispatchMouseEvent", { type, ...xy, button: "left", clickCount: 1 });
    await cdp("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "a",
      code: "KeyA",
      modifiers: 4,
      commands: ["selectAll"]
    });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 4 });
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace" });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace" });
    await cdp("Input.insertText", { text: val });
    await until(async () => (await value(label)) === val, `fill:${label}`, 4000);
  }
  const value = (label) =>
    ev(
      `([...document.querySelectorAll('input,textarea')].find(e=>e.getAttribute('aria-label')===${JSON.stringify(label)}&&e.offsetWidth)||{}).value`
    );
  const goto = async () => {
    await cdp("Page.navigate", { url });
    await waitText("工作台");
  };
  await goto();
  ready = true;
  await snap("stage");
  await click("工作台");
  await waitText("调音台");
  if (mode === "run") {
    const frameDir = join(root, "web-frames");
    mkdirSync(frameDir, { recursive: true });
    capture = true;
    const film = (async () => {
      while (capture) {
        const shot = await cdp("Page.captureScreenshot", { format: "jpeg", quality: 68 });
        const file = `${String(shots.length).padStart(5, "0")}.jpg`;
        writeFileSync(join(frameDir, file), Buffer.from(shot.data, "base64"));
        shots.push({ file, ms: performance.now() - started });
        await delay(160);
      }
    })().catch((e) => errors.push(String(e)));
    try {
      await click("校准回放");
      await until(
        async () => (await text()).includes("校准结束") || records.find((r) => r.type === "error"),
        "audio calibration",
        35000
      );
      const problem = records.find((r) => r.type === "error");
      if (problem) throw Error(problem.data);
      await snap("mixer");
      await click("航行档案");
      await click("写档");
      await waitText("已保存 A");
      await click("导出");
      await waitText("已导出");
      const first = JSON.parse(await value("交换信封"));
      await click("调音台");
      await click("总线音量");
      await waitText("65%");
      await click("航行档案");
      await click("写档");
      await waitText("已保存 A");
      await click("导出");
      await waitText("已导出");
      const second = JSON.parse(await value("交换信封"));
      assert.notEqual(
        first.payload.sections["field.instrument"].data.volume,
        second.payload.sections["field.instrument"].data.volume
      );
      writeFileSync(join(root, "web-envelope.json"), JSON.stringify(second));
      await snap("saved");
      await goto();
      await click("工作台");
      await waitText("调音台");
      await click("航行档案");
      await waitText("档位列表");
      await click("读档");
      await waitText(`已读取 A · ${second.payload.runtime.clock.ticks} tick`);
      await click("档位列表");
      await waitText("档位 A");
      await fill("档位名", ".north");
      await click("写档");
      await waitText("已保存 .north");
      await click("档位列表");
      await waitText(".north、A");
      await click("删档");
      await waitText("已删除 .north");
      await click("档位列表");
      await waitText("档位 A");
      await snap("cold");
      await click("返回观测");
      await click("断开会话");
      await waitText("重新接入");
    } finally {
      capture = false;
      await film;
      writeFileSync(join(frameDir, "frames.json"), JSON.stringify(shots));
    }
  } else if (mode === "import") {
    const raw = readFileSync(join(root, "mac-envelope.json"), "utf8"),
      e = JSON.parse(raw);
    await click("航行档案");
    await waitText("档位列表");
    await fill("档位名", e.slot.id);
    await fill("交换信封", raw);
    await click("导入");
    await waitText("已导入", 12000);
    await click("读档");
    await waitText(`已读取 ${e.slot.id} · ${e.payload.runtime.clock.ticks} tick`);
    await click("导出");
    await waitText("已导出");
    assert.deepEqual(JSON.parse(await value("交换信封")), e);
    await snap("return");
  }
  console.log({ mode, records: records.length, errors, shots: shots.length });
} finally {
  writeFileSync(
    join(root, `web-${mode}.json`),
    JSON.stringify({ ready, records, errors, shots: shots.length }, null, 2)
  );
  socket?.close();
  chrome.kill();
}
