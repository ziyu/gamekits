import { expect, open, test } from "nsh/test";

const DESKTOP = { width: 1280, height: 800 } as const;

test("switches across scenes with clean dispose -> boot lifecycle", async () => {
  const app = await open("./App.tsx", DESKTOP);
  await app.waitFor("Tiny Camp");
  await app.waitFor("boot 1 · dispose 0 · live 1");
  await app.screenshot("sandbox-w0-tiny-camp-2d.png");

  await app.press("id:scene-btn-combat");
  await app.waitFor("Combat Range");
  await app.waitFor("boot 2 · dispose 1 · live 1");

  await app.press("id:scene-btn-character-controller-lab");
  await app.waitFor("Character Controller Lab");
  await app.waitFor("boot 3 · dispose 2 · live 1");
  await app.screenshot("sandbox-w0-character-3d.png");

  await app.press("id:scene-btn-navigation-lab");
  await app.waitFor("Navigation Lab");
  await app.waitFor("boot 4 · dispose 3 · live 1");

  await app.press("id:scene-btn-tiny-camp");
  await app.waitFor("Tiny Camp");
  await app.waitFor("boot 5 · dispose 4 · live 1");
  expect(app.texts().some((text) => text.includes("slots 1"))).toBe(true);
}, 60000);

test("isolates HUD clicks from stage pick and routes viewport pick once", async () => {
  const app = await open("./App.tsx", DESKTOP);
  await app.waitFor("boot 1 · dispose 0 · live 1");
  await app.waitFor("picks=0");

  // HUD buttons must not leak clicks into stage pick.
  await app.press("id:pause-btn");
  await app.waitFor("Resume");
  await app.waitFor("picks=0");

  // Stage click increments pick exactly once.
  await app.press("id:sandbox-stage");
  await app.waitFor("picks=1");
});

test("handles Chinese text input and accessible Briefing modal focus isolation", async () => {
  const app = await open("./App.tsx", DESKTOP);
  await app.waitFor("boot 1 · dispose 0 · live 1");

  // Switch to Controls tab, type Chinese text, commit, open Briefing modal.
  await app.press("id:inspector-tabs-controls");
  await app.type("id:chinese-note-input", "沙盒架构验证");
  await app.press("id:save-note-btn");
  await app.waitFor("已记录: 沙盒架构验证");

  await app.press("id:briefing-btn");
  await app.waitFor("备注: 沙盒架构验证");
  await app.screenshot("sandbox-w0-modal-chinese.png");
  await app.press("id:briefing-modal-close");
  await app.waitFor("Tiny Camp");
}, 60000);

test("opens NSH DevTools skeleton shell with 7 panels and docks cleanly", async () => {
  const app = await open("./App.tsx", DESKTOP);
  await app.waitFor("DevTools (7)");
  await app.press("id:devtools-nsh-launcher");
  await app.waitFor("GameKits DevTools");
  await app.press("id:devtools-nsh-tabs-gamekits.devtools.commands");
  await app.waitFor("Registered Commands");
  await app.screenshot("sandbox-w0-devtools-shell.png");
  await app.press("id:devtools-nsh-shell-dock-toggle");
  await app.press("id:devtools-nsh-shell-close");
  await app.waitFor("DevTools (7)");
});
