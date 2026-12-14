import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const [playwright, chromiumPath, url, output] = process.argv.slice(2);
const evidence = resolve(output);
await mkdir(evidence, { recursive: true });
const { chromium } = await import(playwright);
const browser = await chromium.launch({ executablePath: chromiumPath, headless: false });
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  acceptDownloads: true
});
await context.grantPermissions(["clipboard-read", "clipboard-write"], {
  origin: new URL(url).origin
});
const page = await context.newPage();
const ui = (id) => page.locator(`[data-testid="${id}"]`);
const shown = (text) => page.getByText(text, { exact: true }).first().waitFor();
const shot = (name) => page.screenshot({ path: resolve(evidence, `${name}.png`) });

try {
  await page.goto(url);
  await ui("devtools-nsh-launcher").click();
  async function checkResize(axis) {
    const dock = ui("devtools-nsh-shell");
    const handle = await ui("devtools-nsh-resize").boundingBox();
    const measure = axis === "x" ? "width" : "height";
    const before = (await dock.boundingBox())[measure];
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - (axis === "x" ? 100 : 0), y - (axis === "y" ? 100 : 0), {
      steps: 12
    });
    await page.mouse.up();
    assert.ok((await dock.boundingBox())[measure] > before + 50, `Dock did not resize on ${axis}`);
  }
  await checkResize("x");
  for (const [panel, source] of [
    ["host", "sandbox.tiny-camp.host"],
    ["runtime", "sandbox.tiny-camp.runtime"],
    ["content", "sandbox.tiny-camp.data"],
    ["presentation", "sandbox.tiny-camp.input"],
    ["performance", "sandbox.tiny-camp.host"],
    ["save", "sandbox.tiny-camp.save"]
  ]) {
    await ui(`devtools-nsh-tabs-devtools.${panel}`).click();
    const filter = ui("devtools-nsh-filter").getByRole("textbox");
    await filter.fill(source);
    await ui(`devtools-source-${source}`).click();
    await ui("devtools-nsh-copy").click();
    await shown("Copied JSON");
    const payload = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    assert.ok(payload && Object.keys(payload).length, `${panel} source copied an empty snapshot`);
    await shot(panel);
  }
  await ui("devtools-nsh-tabs-gamekits.devtools.commands").click();
  await ui("devtools-cmd-sandbox.toggle_pause").click();
  await shown("sandbox.toggle_pause completed");
  await ui("devtools-nsh-shell-dock-toggle").click();
  await checkResize("y");
  await ui("devtools-nsh-shell-close").click();
  await shown("Resume");
  await ui("tc-pause-btn").click();
  await shown("Pause");
  await ui("scene-btn-multiplayer-projectile-lab").click();
  await shown("3 LOCAL PEERS");
  await ui("mp-canvas").click({ position: { x: 200, y: 150 } });
  await page.getByText("Keyboard active", { exact: false }).first().waitFor();
  await page.keyboard.press("2");
  await shown("Keyboard active · Helios Caster");
  await page.keyboard.press("Space");
  await shown("CONFIRMED");
  const download = page.waitForEvent("download");
  await ui("mp-export-events").click();
  const first = resolve(evidence, "projectile-events.json");
  await (await download).saveAs(first);
  const trace = JSON.parse(await readFile(first, "utf8"));
  assert.equal(trace.shots[0].weaponId, "plasma-caster");
  assert.equal(trace.records[0].correlationId, trace.shots[0].correlationId);
  assert.ok(trace.records[0].authority, "Authority projectile record is missing");
  await ui("devtools-nsh-launcher").click();
  await ui("devtools-nsh-tabs-devtools.multiplayer").click();
  await ui("devtools-source-sandbox.projectile-field.multiplayer").click();
  await ui("devtools-nsh-copy").click();
  await shown("Copied JSON");
  const multiplayer = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  assert.ok(multiplayer, "Multiplayer snapshot was empty");
  await shot("multiplayer");
  await shown("Back to panel");
  await page.getByText("Back to panel", { exact: true }).click();
  await ui("devtools-nsh-filter").getByRole("textbox").fill("no matching data");
  await shown("No matching sources");
  await page.keyboard.press("1");
  await page.keyboard.press("Space");
  await ui("devtools-nsh-shell-close").click();
  const secondDownload = page.waitForEvent("download");
  await ui("mp-export-events").click();
  const second = resolve(evidence, "projectile-events-after-filter.json");
  await (await secondDownload).saveAs(second);
  const after = JSON.parse(await readFile(second, "utf8"));
  assert.deepEqual(
    after.shots.map(({ correlationId, weaponId }) => [correlationId, weaponId]),
    trace.shots.map(({ correlationId, weaponId }) => [correlationId, weaponId])
  );
  await writeFile(
    resolve(evidence, "interaction.json"),
    JSON.stringify({ multiplayer, trace }, null, 2)
  );
} finally {
  await browser.close();
}
