import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [
  playwrightModule,
  executablePath,
  frozenUrl,
  nshUrl,
  nshLog,
  evidenceDir = ".nsh-cache/w1/aws"
] = process.argv.slice(2);
if (!playwrightModule || !executablePath || !frozenUrl || !nshUrl || !nshLog) {
  throw Error(
    "Usage: node apps/sandbox/test/w1-web-smoke.mjs <playwright entry> <chromium> <frozen URL> <NSH URL> <NSH probe log> [evidence dir]"
  );
}
const { chromium } = await import(pathToFileURL(resolve(playwrightModule)).href);
const output = resolve(evidenceDir);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });
const report = {};
const timeout = 30_000;

async function frozenPlay(page) {
  await page.goto(frozenUrl);
  await page.waitForFunction(
    () => {
      const root = document.querySelector('[data-scene="tiny-camp"]');
      return (
        root?.querySelectorAll("canvas").length === 2 &&
        Number(root.querySelector('[data-ui="tick"]')?.textContent) > 0
      );
    },
    null,
    { timeout }
  );
  const camp = page.locator('[data-scene="tiny-camp"]');
  await camp
    .getByRole("button", { name: /worker 1\b/i })
    .first()
    .click();
  await camp.locator('[data-ui="inspector-body"] [data-camera-follow]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-ui="camera-mode"]')?.textContent === "follow"
  );
  await camp.locator('[data-ui="inspector-body"] [data-camera-stop-follow]').click();
  for (const tab of ["runtime", "content", "rules", "host", "actor"]) {
    await camp.locator(`[data-inspector-tab="${tab}"]`).click();
  }
  await page.screenshot({ path: resolve(output, "frozen-tiny-camp.png") });

  await page.getByRole("link", { name: /character controller lab/i }).click();
  await page.waitForFunction(
    () => {
      const root = document.querySelector('[data-scene="character-controller-lab"]');
      return (
        root?.dataset.grounded === "true" &&
        root.querySelector("canvas") &&
        Number(root.querySelector('[data-ui="tick"]')?.textContent) > 0 &&
        Number(root.querySelector('[data-ui="queries"]')?.textContent) > 0 &&
        root.querySelectorAll("[data-station-id]").length === 5 &&
        /character controller lab/i.test(root.textContent)
      );
    },
    null,
    { timeout }
  );
  const lab = page.locator('[data-scene="character-controller-lab"]');
  await lab.locator('[data-station-id="platform"]').click();
  await lab.getByLabel("Character Controller Lab game viewport").focus();
  await page.keyboard.down("w");
  await page.waitForFunction(
    () => parseFloat(document.querySelector('[data-ui="speed"]')?.textContent) > 2
  );
  await page.keyboard.down("Space");
  await page.waitForFunction(
    () =>
      document.querySelector('[data-scene="character-controller-lab"]')?.dataset.grounded ===
      "false"
  );
  await page.keyboard.up("Space");
  await page.keyboard.up("w");
  const diagnostics = JSON.parse(await lab.locator('[data-ui="diagnostics"]').textContent());
  await page.screenshot({ path: resolve(output, "frozen-character-lab.png") });
  // Koota has per-realm state. Run the frozen-source harness in its own browser realm.
  const replay = await page.context().newPage();
  try {
    await replay.route("**/w1-replay.html", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>W1 fixed replay</title>"
      })
    );
    await replay.route("**/w1-frozen-replay.js", (route) =>
      route.fulfill({ path: resolve(output, "frozen-replay.js"), contentType: "text/javascript" })
    );
    await replay.goto(new URL("w1-replay.html", frozenUrl).href);
    const fixed = await replay.evaluate(async () => (await import("./w1-frozen-replay.js")).report);
    return { fixed, diagnostics };
  } finally {
    await replay.close();
  }
}

async function canvasStates(page, count) {
  await page.waitForFunction(
    (expected) => {
      const canvases = [...document.querySelectorAll("canvas[data-gpu-status]")];
      return (
        canvases.length === expected &&
        canvases.every((canvas) => canvas.dataset.gpuStatus !== "pending")
      );
    },
    count,
    { timeout }
  );
  return page.locator("canvas[data-gpu-status]").evaluateAll((canvases) =>
    canvases.map(({ dataset }) => ({
      status: dataset.gpuStatus,
      reason: dataset.gpuError ?? null
    }))
  );
}

async function nshPlay(page) {
  const transitions = [];
  page.on("console", (message) => {
    const event = message.text().match(/gamekits\.session (started|disposed) ([^\s]+)/);
    if (event) transitions.push(event.slice(1));
  });
  await page.goto(nshUrl);
  const ui = (id) => page.getByTestId(id);
  await ui("tc-pause-btn").waitFor();
  assert.deepEqual(transitions, [["started", "sandbox.tiny-camp"]]);
  const initialCanvases = await canvasStates(page, 2);
  await ui("tc-pause-btn").click();
  await ui("tc-select-entity-entity-8").click();
  assert.match(await ui("tc-selection-card-label").textContent(), /worker 1/i);
  await ui("tc-card-follow").click();
  assert.match(await ui("tc-hud-camera").textContent(), /follow/i);
  await ui("tc-card-follow").click();
  await ui("tc-confirm-btn").click();
  await ui("tc-pause-btn").click();
  await ui("tc-timeline-filter-gas").click();
  for (const tab of ["runtime", "content", "rules", "host"]) {
    await ui(`tc-inspector-tabs-${tab}`).click();
    if (tab === "content")
      await ui("tc-content-scroll").getByText("2/0", { exact: true }).waitFor();
  }
  await ui("tc-save-btn").click();
  await page.waitForFunction(() =>
    /saved tick/.test(document.querySelector('[data-testid="tc-hud-save"]')?.textContent ?? "")
  );
  const saved = await ui("tc-hud-save").textContent();
  await ui("tc-load-btn").click();
  await page.waitForFunction(() =>
    /loaded Tiny Camp Local/.test(
      document.querySelector('[data-testid="tc-hud-save"]')?.textContent ?? ""
    )
  );
  const loaded = await ui("tc-hud-save").textContent();
  assert.equal(loaded.match(/tick (\d+)/)?.[1], saved.match(/tick (\d+)/)?.[1]);

  const stage = ui("tiny-camp-stage");
  await stage.focus();
  const before = await ui("tc-hud-camera").textContent();
  await page.keyboard.down("d");
  await page.waitForFunction(
    (text) => document.querySelector('[data-testid="tc-hud-camera"]')?.textContent !== text,
    before
  );
  await page.keyboard.up("d");
  const note = page.getByRole("textbox", { name: /营地中文备注/ });
  await note.click();
  const focusedCamera = await ui("tc-hud-camera").textContent();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "营地测试",
    selectionStart: 4,
    selectionEnd: 4
  });
  await cdp.send("Input.insertText", { text: "营地测试" });
  await page.keyboard.type("wasd");
  assert.equal(await ui("tc-hud-camera").textContent(), focusedCamera);
  await ui("tc-save-note-btn").click();
  await ui("tc-briefing-btn").click();
  assert.match(await ui("tc-briefing-note-echo").textContent(), /营地测试wasd/);
  await page.screenshot({ path: resolve(output, "nsh-tiny-camp-focus.png") });
  await ui("tc-briefing-modal-close").click();
  await page.screenshot({ path: resolve(output, "nsh-tiny-camp.png") });

  await ui("scene-btn-character-controller-lab").click();
  await page.waitForFunction(
    () => {
      const status = document.querySelector('[data-testid="cc-mode-hud"]')?.textContent;
      return (
        /grounded/i.test(status ?? "") &&
        document.querySelectorAll('[data-testid^="cc-station-"]').length === 5 &&
        /character controller lab/i.test(
          document.querySelector('[data-testid="cc-masthead"]')?.textContent ?? ""
        )
      );
    },
    null,
    { timeout }
  );
  const labCanvases = await canvasStates(page, 1);
  await ui("cc-station-platform").click();
  const stageBounds = await ui("cc-stage").boundingBox();
  assert.ok(stageBounds, "character viewport is visible");
  const dragX = stageBounds.x + stageBounds.width / 2;
  const dragY = stageBounds.y + stageBounds.height / 2;
  const readYaw = async () => {
    const text = await ui("cc-camera-yaw").textContent();
    const value = Number(text?.match(/(-?\d+\.\d+)r/)?.[1]);
    assert.ok(Number.isFinite(value), `Expected camera yaw, got ${text}`);
    return value;
  };
  const moveCamera = async (x, limit, direction) => {
    await page.mouse.move(dragX + x, dragY);
    await page.waitForFunction(
      ({ limit, direction }) => {
        const text = document.querySelector('[data-testid="cc-camera-yaw"]')?.textContent;
        const yaw = Number(text?.match(/(-?\d+\.\d+)r/)?.[1]);
        return direction * (yaw - limit) > 0.1;
      },
      { limit, direction }
    );
    return readYaw();
  };
  await page.mouse.move(dragX, dragY);
  await page.mouse.down();
  const initialYaw = await readYaw();
  const rightYaw = await moveCamera(48, initialYaw, -1);
  const heldYaw = await moveCamera(96, rightYaw, -1);
  const leftYaw = await moveCamera(40, heldYaw, 1);
  await page.mouse.up();
  await page.mouse.move(dragX, dragY, { steps: 4 });
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  );
  assert.equal(await readYaw(), leftYaw, "hover after release leaves yaw unchanged");
  await ui("cc-stage").focus();
  await page.keyboard.down("w");
  await page.waitForFunction(
    () => parseFloat(document.querySelector('[data-testid="cc-speed-hud"]')?.textContent) > 2
  );
  await page.keyboard.down("Space");
  await page.waitForFunction(() =>
    /airborne/i.test(document.querySelector('[data-testid="cc-mode-hud"]')?.textContent ?? "")
  );
  await page.keyboard.up("Space");
  await page.keyboard.up("w");
  await page.screenshot({ path: resolve(output, "nsh-character-lab.png") });
  await ui("scene-btn-tiny-camp").click();
  await ui("tc-pause-btn").waitFor();
  assert.deepEqual(transitions, [
    ["started", "sandbox.tiny-camp"],
    ["disposed", "sandbox.tiny-camp"],
    ["started", "sandbox.character-controller-lab"],
    ["disposed", "sandbox.character-controller-lab"],
    ["started", "sandbox.tiny-camp"]
  ]);
  const returnedCanvases = await canvasStates(page, 2);
  const gpu = await page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) return null;
    return {
      architecture: adapter.info.architecture,
      vendor: adapter.info.vendor,
      fallback: adapter.info.isFallbackAdapter
    };
  });
  return {
    saved,
    loaded,
    focusedCamera,
    initialYaw,
    rightYaw,
    heldYaw,
    leftYaw,
    gpu,
    initialCanvases,
    labCanvases,
    returnedCanvases
  };
}

try {
  for (const [name, play] of [
    ["frozen", frozenPlay],
    ["nsh", nshPlay]
  ]) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: output, size: { width: 1152, height: 720 } }
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    try {
      report[name] = await play(page);
      assert.deepEqual(pageErrors, []);
    } catch (error) {
      await page
        .screenshot({ path: resolve(output, `${name}-failure.png`), timeout: 8_000 })
        .catch(() => {});
      throw error;
    } finally {
      await context.close();
      await page.video().saveAs(resolve(output, `${name}-play.webm`));
      await page.video().delete();
      await writeFile(resolve(output, "web-smoke.json"), JSON.stringify(report, null, 2) + "\n");
    }
  }
} finally {
  await browser.close();
}

const chunks = [
  ...(await readFile(nshLog, "utf8")).matchAll(/GAMEKITS_W1_PARITY (\d+) ([^\r\n]*)/g)
];
let payload = "";
for (const [, offset, part] of chunks.sort((a, b) => Number(a[1]) - Number(b[1]))) {
  assert.equal(Number(offset), payload.length);
  payload += part;
}
const candidate = JSON.parse(payload);
// Both probes compare the serialized evidence format, which canonicalizes signed zero.
const frozen = JSON.parse(JSON.stringify(report.frozen.fixed));
assert.deepEqual(candidate.platformRides, frozen.platformRides);
for (const [phase, fields] of Object.entries(frozen.tinyCamp)) {
  for (const [field, value] of Object.entries(fields)) {
    assert.equal(candidate.tinyCamp[phase][field], value, `Tiny Camp ${phase}.${field}`);
  }
}
await writeFile(
  resolve(output, "fixed-comparison.json"),
  JSON.stringify({ frozen, candidate }, null, 2) + "\n"
);
console.log("Frozen Web and NSH Web passed UI interaction and fixed-tick comparison.");
console.log("Browser WebGPU status:", JSON.stringify(report.nsh.returnedCanvases));
