import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [playwright, chromium, frozenUrl] = process.argv.slice(2);
if (!playwright || !chromium || !frozenUrl) {
  throw new Error("Usage: w3-ai-art.mjs PLAYWRIGHT_ENTRY CHROMIUM FROZEN_URL");
}
const output = resolve("apps/sandbox/src/scenes/ai-lab/art");
const { chromium: engine } = await import(pathToFileURL(resolve(playwright)).href);
const browser = await engine.launch({ executablePath: resolve(chromium) });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 1
  });
  await page.goto(new URL("?scene=ai-lab", frozenUrl).href);
  await page.locator(".ai-lab__animal").first().waitFor();
  await page.getByRole("button", { name: "暂停" }).click();
  await page.evaluate(() => document.fonts.ready);
  await mkdir(output, { recursive: true });
  const files = {};
  async function capture(file, locator) {
    const path = resolve(output, `${file}.png`);
    await locator.screenshot({ path, animations: "disabled", omitBackground: true });
    files[`${file}.png`] = createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
  }
  const habitat = page.locator(".ai-lab__habitat");
  const useTerrain = await page.addStyleTag({
    content: `
    .ai-lab__habitat { width: 960px !important; height: 540px !important; }
    .ai-lab__habitat > :not(.ai-lab__terrain) { visibility: hidden !important; }
    *, *::before, *::after { transition: none !important; animation: none !important; }
  `
  });
  for (const period of ["day", "dawn", "dusk", "night", "alert"]) {
    await habitat.evaluate((element, value) => {
      element.dataset.period = value === "alert" ? "day" : value;
      element.dataset.alert = String(value === "alert");
    }, period);
    await capture(`terrain-${period}`, habitat);
  }
  await useTerrain.evaluate((element) => element.remove());
  await page.addStyleTag({
    content: `
    html, body { background: transparent !important; }
    body > :not([data-art-stage]) { visibility: hidden !important; }
    [data-art-stage] { position: fixed; top: 0; left: 0; z-index: 10000;
      width: 96px; height: 96px; display: grid; place-items: center; }
    [data-art-stage] *, [data-art-stage] *::before, [data-art-stage] *::after {
      transition: none !important; animation: none !important; }
    [data-art-stage] .ai-lab__animal { position: relative; inset: auto; transform: none;
      width: 64px; height: 64px; min-width: 0; }
    [data-art-stage] .ai-lab__animal-glyph { width: 64px; height: 64px; transform: none; }
    [data-art-stage] .ai-lab__obstacle { position: relative; inset: auto;
      width: 80px !important; height: 46px !important; transform: none; }
  `
  });
  await page.evaluate(() => {
    const stage = document.createElement("div");
    stage.dataset.artStage = "";
    document.body.append(stage);
  });
  const stage = page.locator("[data-art-stage]");
  for (const species of ["rabbit", "squirrel", "hedgehog", "mouse"]) {
    const source = page.locator(`.ai-lab__animal[data-species="${species}"]`).first();
    await source.evaluate((original) => {
      const copy = original.cloneNode(false);
      copy.removeAttribute("style");
      for (const key of ["selected", "facing", "replanning", "critical", "scheduler"])
        delete copy.dataset[key];
      copy.append(original.querySelector("svg").cloneNode(true));
      document.querySelector("[data-art-stage]").replaceChildren(copy);
    });
    await capture(species, stage);
  }
  for (const variant of ["berries", "clover", "seeds", "mushrooms", "water", "shelter"]) {
    await page
      .locator(`.resource-glyph--${variant}`)
      .first()
      .evaluate((original) => {
        document.querySelector("[data-art-stage]").replaceChildren(original.cloneNode(true));
      });
    await capture(variant, stage);
  }
  for (const kind of ["fallen-log", "rock"]) {
    await page
      .locator(`.ai-lab__obstacle[data-kind="${kind}"]`)
      .first()
      .evaluate((original) => {
        const copy = original.cloneNode(false);
        copy.dataset.enabled = "true";
        copy.append(original.querySelector("i").cloneNode(true));
        document.querySelector("[data-art-stage]").replaceChildren(copy);
      });
    await capture(kind, stage);
  }
  await writeFile(
    resolve(output, "manifest.json"),
    `${JSON.stringify(
      {
        source: "451c53657cbd2ecb9cef4d27c4a4179fee2e153a",
        browser: browser.version(),
        files
      },
      null,
      2
    )}\n`
  );
} finally {
  await browser.close();
}
