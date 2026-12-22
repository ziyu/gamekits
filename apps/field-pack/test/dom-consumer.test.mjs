import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");

test("a DOM host consumes the TSX, keyed table and press contracts without an SDK", async () => {
  const { chromium } = await import("playwright-core");
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL("dom-consumer.tsx", import.meta.url))],
    alias: {
      "#ui-controls": fileURLToPath(new URL("dom-button.ts", import.meta.url)),
      "#ui-primitives": fileURLToPath(new URL("dom-primitives.ts", import.meta.url))
    },
    bundle: true,
    format: "iife",
    globalName: "consumer",
    write: false,
    jsx: "automatic",
    metafile: true
  });
  assert.ok(Object.keys(bundle.metafile.inputs).every((name) => !name.includes("/nsh")));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM, headless: true });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const state = await page.evaluate(() => {
      const container = document.body.appendChild(document.createElement("section"));
      const commands = [];
      const actions = consumer.mountActions(container, (cmd) => commands.push(cmd.type));
      actions.update([
        { id: "rest", label: "Rest" },
        { id: "sort", label: "Sort" }
      ]);
      const [rest, sort] = container.children;
      rest.click();
      sort.click();
      actions.update([
        { id: "rest", label: "Waiting", disabled: true },
        { id: "sort", label: "Sort", visible: false }
      ]);
      rest.click();
      sort.click();
      const renamed =
        rest === container.firstChild &&
        rest.textContent === "Waiting" &&
        rest.getAttribute("aria-label") === "Waiting" &&
        rest.disabled &&
        container.children.length === 1;
      actions.update([{ id: "rest", label: "Resume" }]);
      rest.click();
      actions.dispose();
      actions.dispose();
      rest.click();
      const actionLifetime =
        renamed && actions.released() === 2 && container.childElementCount === 0;
      const items = [
        { id: "z", name: "Zinc" },
        { id: "locked", name: "Ash" },
        { id: "b", name: "Brass" }
      ];
      const host = consumer.mountCollection(container, items);
      const button = container.querySelector('[data-id="z"]');
      button.focus();
      button.click();
      host.sort();
      const retained =
        button === container.lastChild &&
        button === document.activeElement &&
        button.getAttribute("aria-pressed") === "true";
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "Home" }));
      const navigated = document.activeElement.dataset.id;
      host.update([{ id: "b", name: "Bronze" }]);
      const updated = container.textContent;
      host.update([]);
      const empty = container.textContent;
      host.update(items);
      const last = container.firstChild;
      host.dispose();
      last.click();
      return {
        commands,
        actionLifetime,
        retained,
        navigated,
        updated,
        empty,
        disposed:
          container.childElementCount === 0 &&
          [button, last].every((node) => node.onclick === null && node.onkeydown === null)
      };
    });
    assert.deepEqual(state, {
      commands: ["rest", "sort", "rest"],
      actionLifetime: true,
      retained: true,
      navigated: "b",
      updated: "Bronze",
      empty: "No supplies",
      disposed: true
    });
  } finally {
    await browser.close();
  }
});
