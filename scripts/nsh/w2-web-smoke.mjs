import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [playwright, executablePath, originalUrl, nshUrl, output = ".nsh-cache/w2/aws/browser"] =
  process.argv.slice(2);
if (!playwright || !originalUrl || !nshUrl)
  throw Error(
    "Usage: w2-web-smoke.mjs <playwright entry> <chromium> <frozen URL> <NSH URL> [evidence directory]"
  );
const { chromium } = await import(pathToFileURL(resolve(playwright)).href);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });
const evidence = {};
let failed = false;
const combatActions = ["melee", "hitscan", "area", "cover", "heal", "projectile"];
const actors = [
  "close-target",
  "area-target-left",
  "area-target",
  "area-target-right",
  "covered-target",
  "support-drone"
];

for (const [target, url] of [
  ["frozen", originalUrl],
  ["nsh", nshUrl]
]) {
  const cases = (evidence[target] = {});
  for (const scene of ["combat", "animator-lab", "audio-lab"]) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: output }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const issues = [];
    page.on("pageerror", (error) => issues.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") issues.push(message.text());
    });
    const data = (cases[scene] = { issues });
    const ui = (id) => page.getByTestId(id);
    const clickText = (name) => page.getByRole("button", { name, exact: true }).click();
    const original = target === "frozen";
    const take = (suffix) =>
      page.screenshot({ path: resolve(output, `${target}-${scene}-${suffix}.png`) });
    try {
      await page.goto(original ? new URL(`?scene=${scene}`, url).href : url);
      if (!original) await ui(`scene-btn-${scene}`).click();
      const read = () =>
        page
          .locator(
            original
              ? `[data-scene="${scene}"]`
              : `[data-testid="${scene === "combat" ? "combat-range" : scene}"]`
          )
          .innerText();
      if (scene === "combat") {
        const result = original ? page.locator('[data-ui="combat-result"]') : ui("combat-result");
        const reset = original ? page.locator("[data-combat-reset]") : ui("combat-reset");
        const hp = (id) =>
          original
            ? page.locator(`[data-combat-actor-id="${id}"] strong`)
            : ui(`combat-health-${id}`);
        const bolts = original
          ? page.locator('[data-ui="combat-projectile-count"]')
          : ui("combat-projectiles");
        data.actions = [];
        for (const id of combatActions) {
          await reset.click();
          await (
            original ? page.locator(`[data-combat-action="${id}"]`) : ui(`combat-${id}`)
          ).click();
          if (id === "area") await take("area");
          if (id === "projectile") {
            const launched = await bolts.innerText();
            assert.match(launched, /\b1\b/, "projectile was in flight after launch");
            await page
              .getByText("close target took a confirmed payload", { exact: true })
              .first()
              .waitFor();
          }
          data.actions.push({
            id,
            result: await result.innerText(),
            health: await Promise.all(
              actors.map(async (actor) => Number((await hp(actor).innerText()).match(/\d+$/)?.[0]))
            ),
            projectiles: Number((await bolts.innerText()).match(/\d+$/)?.[0])
          });
        }
      } else if (scene === "animator-lab") {
        const action = (id, label) => (original ? clickText(label) : ui(`animator-${id}`).click());
        await action("run", "RUN");
        await page.getByText(/Speed parameter set to 0.42/).waitFor();
        await action("sprint", "SPRINT");
        await action("idle", "IDLE");
        await action("burst", "BURST ×3 queue-one");
        await page
          .getByText(original ? /^pulse$/ : / · pulse · /)
          .first()
          .waitFor();
        await action("hit", "HIT REACTION interrupt / 30");
        await page
          .getByText(original ? /^impact$/ : / · impact · /)
          .first()
          .waitFor();
        if (original) await page.locator("#animator-lab-phase").fill("0.65");
        else await ui("animator-phase-inc").click();
        await page.getByText(/Gameplay phase restored at 65%/).waitFor();
        await page
          .getByText(original ? /^CALIBRATE$/ : /CALIBRATE · gameplay-phase/)
          .first()
          .waitFor();
        data.phase = await read();
        await take("phase");
        await action("cancel", "RELEASE PHASE AUTHORITY");
        await action("auto", "RUN AUTO CHECK");
        await page.getByText(/Auto sequence: run transition/).waitFor();
        await action("auto-pause", "PAUSE AUTO RUN");
        await action("reset", "RESET GEN");
        data.reset = await read();
        data.gpu = await page.locator("canvas[data-gpu-status]").evaluateAll((canvases) =>
          canvases.map((canvas) => ({
            status: canvas.dataset.gpuStatus,
            reason: canvas.dataset.gpuError
          }))
        );
      } else {
        const action = (id, label) => (original ? clickText(label) : ui(`audio-${id}`).click());
        await action("unlock", "Unlock device");
        await page
          .getByText(/^(Device )?unlocked$/)
          .first()
          .waitFor();
        data.unlocked = await read();
        for (const index of [1, 2, 3, 4]) {
          await (
            original
              ? page.locator(`[data-audio-action="music-program-${index}"]`)
              : ui(`audio-music-${index}`)
          ).click();
        }
        await action("music-pause", "Pause music");
        await action("music-resume", "Resume music");
        await action("weapon", "SEQ Weapon A/B variation");
        await action("burst", "03× Burst Concurrency");
        await action("impact", "LYR Impact 2 native tracks");
        await action("scheduled", "+0.5 Scheduled Delayed start");
        await action("dedupe", "DUP Dedupe pair Bounded identity");
        await action("scout", "Play scout");
        await action("operator-queue", "Queue operator");
        await action("operator-replace", "Priority replace");
        await action("dialogue-skip", "Skip current");
        await action("mix-sfx", "SFX focus");
        await action("pan-tone", "Start pan tone");
        await action("pan-sweep", "Auto sweep");
        await action("distance-tone", "Start distance tone");
        await (
          original
            ? page.getByRole("button", { name: /^Set distance to 12 metres/ })
            : ui("audio-distance-12")
        ).click();
        await action("field-tone", "Start 2D field");
        await action("field-right", "Right");
        await action("field-left", "Left");
        data.playing = await read();
        await take("field");
        await action("suspend", "Suspend output");
        await action("resume", "Resume output");
        await action("music-stop", "Stop music");
        if (!original) {
          data.meter = await ui("audio-device-meter").innerText();
          await ui("scene-btn-combat").click();
          await ui("scene-btn-audio-lab").click();
          await ui("audio-assets").getByText("14/14 assets", { exact: true }).waitFor();
        }
      }
      data.passed = true;
    } catch (error) {
      failed = true;
      data.error = String(error);
      await take("failure");
      data.visible = await page.locator("body").innerText();
    } finally {
      const video = page.video();
      await context.close();
      await video.saveAs(resolve(output, `${target}-${scene}.webm`));
    }
  }
}
await browser.close();
await writeFile(resolve(output, "interaction.json"), JSON.stringify(evidence, null, 2) + "\n");
if (evidence.frozen.combat.passed && evidence.nsh.combat.passed)
  assert.deepEqual(evidence.frozen.combat.actions, evidence.nsh.combat.actions);
for (const [target, scenes] of Object.entries(evidence)) {
  for (const [scene, { passed, error, issues }] of Object.entries(scenes))
    console.log({ target, scene, passed, error, issues });
}
if (failed) process.exitCode = 1;
