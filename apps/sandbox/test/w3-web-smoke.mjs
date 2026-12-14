import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [playwright, executablePath, originalUrl, nshUrl, output = ".nsh-cache/w3/aws/browser"] =
  process.argv.slice(2);
const requestedTarget = process.env.W3_BROWSER_TARGET;
const requestedScene = process.env.W3_BROWSER_SCENE;
assert(
  playwright && executablePath && originalUrl && nshUrl,
  "Usage: w3-web-smoke.mjs PLAYWRIGHT CHROMIUM FROZEN_URL NSH_URL [EVIDENCE]"
);
const { chromium } = await import(pathToFileURL(resolve(playwright)).href);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath });
const evidence = {};
try {
  for (const [target, url] of [
    ["frozen", originalUrl],
    ["nsh", nshUrl]
  ]) {
    if (requestedTarget && target !== requestedTarget) continue;
    evidence[target] = {};
    const original = target === "frozen";
    for (const scene of ["ai-lab", "navigation-lab", "multiplayer-projectile-lab"]) {
      if (requestedScene && scene !== requestedScene) continue;
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        recordVideo: { dir: output },
        acceptDownloads: true
      });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      const issues = [];
      page.on("pageerror", (error) => issues.push(error.message));
      const result = (evidence[target][scene] = { issues });
      const ui = (id) => page.getByTestId(id);
      const originalButton = (name) => page.getByRole("button", { name, exact: false }).first();
      const button = (id, name) => (original ? originalButton(name) : ui(id));
      const shot = (name) =>
        page.screenshot({ path: resolve(output, `${target}-${scene}-${name}.png`) });
      try {
        await page.goto(original ? new URL(`?scene=${scene}`, url).href : url);
        if (!original) await ui(`scene-btn-${scene}`).click();
        if (scene === "ai-lab") {
          const notice = original ? page.locator(".ai-lab__notice") : ui("ai-notice");
          await button("ai-pause", "暂停").click();
          await button("ai-step", "单步").click();
          await notice
            .getByText(/250ms/)
            .or(notice.filter({ hasText: /250ms/ }))
            .first()
            .waitFor();
          if (original) await page.locator('.ai-lab__animal[aria-label^="蒲公英"]').click();
          else {
            const map = ui("ai-habitat");
            const box = await map.boundingBox();
            assert(box);
            await map.click({ position: { x: box.width * 0.31, y: box.height * 0.31 } });
          }
          result.selected = await (
            original ? page.locator(".ai-lab__selected-header h2") : ui("ai-selected")
          ).innerText();
          await button("ai-food", "撒些食物").click();
          assert.match(await notice.innerText(), /浆果和种子/);
          await button("ai-rain", "下一场雨").click();
          assert.match(await notice.innerText(), /春雨补满/);
          if (original)
            await page.locator('.ai-lab__obstacle[data-kind="fallen-log"]').first().press("Enter");
          else {
            const map = ui("ai-habitat");
            const box = await map.boundingBox();
            assert(box);
            await map.click({ position: { x: box.width * 0.18, y: box.height * 0.205 } });
          }
          await button("ai-alarm", "敲响警铃").click();
          await button("ai-save", "留下叶印").click();
          await button("ai-step", "单步").click();
          await button("ai-restore", "回到叶印").click();
          result.restored = await notice.innerText();
          assert.match(result.restored, /回到了叶印时刻/);
          await shot("restored");
          const exportButton = button("ai-export", "导出近 10 秒行为日志");
          await exportButton.scrollIntoViewIfNeeded();
          const download = page.waitForEvent("download", { timeout: 8000 });
          await exportButton.click();
          const file = await download;
          await file.saveAs(resolve(output, `${target}-${file.suggestedFilename()}`));
          result.export = file.suggestedFilename();
        } else if (scene === "navigation-lab") {
          result.cases = [];
          const backends = [
            ["ashen-ford", "graph"],
            ["ashen-ford", "grid"],
            ["blackglass-basin", "graph"],
            ["blackglass-basin", "grid"],
            ["blackglass-basin", "recast"]
          ];
          const scenarioButton = (id) =>
            original ? page.locator(`[data-nav-scenario="${id}"]`) : ui(`nav-scenario-${id}`);
          const backendButton = (id) =>
            original ? page.locator(`[data-nav-backend="${id}"]`) : ui(`nav-backend-${id}`);
          const action = (id) =>
            original ? page.locator(`[data-nav-action="${id}"]`) : ui(`nav-action-${id}`);
          const map = original ? page.locator(".navigation-lab canvas") : ui("nav-canvas");
          for (const [scenario, backend] of backends) {
            await scenarioButton(scenario).click();
            await backendButton(backend).click();
            await action("path").click();
            await action("field").click();
            await (
              original ? page.locator('[data-nav-point-mode="goal"]') : ui("nav-point-goal")
            ).click();
            const box = await map.boundingBox();
            assert(box);
            await map.click({ position: { x: box.width * 0.85, y: box.height * 0.55 } });
            await (original ? page.locator('[data-nav-action="gate"]') : ui("nav-gate")).click();
            await action("path").click();
            const notice = await (
              original ? page.locator('[data-ui="navigation-notice"]') : ui("nav-notice")
            ).innerText();
            result.cases.push({ scenario, backend, notice });
            await shot(`${scenario}-${backend}`);
          }
        } else {
          const mp = (id) => (original ? page.locator(`[data-ui="mp-${id}"]`) : ui(`mp-${id}`));
          const selectWeapon = (id) =>
            original ? page.locator(`[data-weapon-id="${id}"]`) : ui(`mp-weapon-${id}`);
          result.weapons = [];
          const canvas = await mp("canvas").boundingBox();
          assert(canvas);
          await mp("canvas").click({
            position: {
              x: 34 + ((canvas.width - 68) * 91) / 120,
              y: 34 + ((canvas.height - 68) * 54) / 72
            }
          });
          for (const weapon of [
            "pulse-carbine",
            "plasma-caster",
            "rocket-pod",
            "scattergun",
            "gravity-ricochet"
          ]) {
            await mp("reset").click();
            await selectWeapon(weapon).click();
            await mp("fire").click();
            await page.waitForTimeout(280);
            await shot(weapon);
            result.weapons.push(weapon);
          }
          await mp("reset").click();
          await mp("fault").click();
          await selectWeapon("pulse-carbine").click();
          await mp("fire").click();
          await page
            .getByText(/CORRECTED/, { exact: false })
            .first()
            .waitFor();
          await shot("cover-correction");
        }
      } catch (error) {
        result.error = String(error);
        await shot("failure").catch(() => {});
        process.exitCode = 1;
      } finally {
        const video = page.video();
        await context.close();
        await video?.saveAs(resolve(output, `${target}-${scene}.webm`));
        console.log(target, scene, result.error ?? "complete");
        await writeFile(
          resolve(output, "interaction.json"),
          JSON.stringify(evidence, null, 2) + "\n"
        );
      }
    }
  }
} finally {
  await browser.close();
}
