import { expect, open, test } from "nsh/test";
const desktop = { width: 1000, height: 720 };

test("pointer and keyboard swap the same keyed supplies", async () => {
  const app = await open("./App.tsx", desktop);
  await app.waitFor("id:slot-tonic");
  const before = app.layout("id:slot-tonic")!,
    next = app.layout("id:slot-north")!;
  await app.drag("id:slot-tonic", { x: next.x - before.x, y: 0 });
  await app.waitFor("Moved Ember tonic");
  expect(app.layout("id:slot-tonic")?.x).toBe(next.x);
  await app.press("id:slot-tonic");
  await app.keyboard.press("m");
  await app.waitFor("Carrying Ember tonic");
  await app.keyboard.press("left");
  await app.keyboard.press("m");
  await app.waitUntil(() => app.layout("id:slot-tonic")?.x === before.x);
  await app.press("id:sort");
  expect(app.accessibility("id:slot-north")).toMatchObject({ pressed: "true" });
});

test("modal isolates keys, restores its trigger, consumes one and starts cooldown", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:use");
  await app.waitFor("id:use-dialog-cancel");
  await app.keyboard.press("m");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:use-dialog-cancel"));
  expect(app.texts()).not.toContain("Carrying Ember tonic");
  await app.keyboard.press("enter");
  await app.waitFor("id:use-dialog-confirm");
  await app.press("id:use-dialog-confirm");
  await app.waitFor("Ready in 2 turns");
  expect(app.accessibility("id:use")).toMatchObject({ disabled: true });
  await app.press("id:rest");
  await app.press("id:rest");
  expect(app.enabled("id:use")).toBe(true);
});

test("unmount drops the carried stack and its keyboard target", async () => {
  const app = await open("./PackMountProbe.tsx", desktop);
  await app.press("id:slot-mint");
  await app.keyboard.press("m");
  await app.waitFor("Carrying River mint");
  await app.press("id:toggle-pack");
  await app.waitUntil(() => !app.shows("id:pack"));
  await app.keyboard.press("m");
  await app.press("id:toggle-pack");
  await app.waitFor("Pack ready");
  expect(app.count("id:slot-mint")).toBe(1);
  expect(app.accessibility("id:slot-tonic")).toMatchObject({ pressed: "true" });
  await app.press("id:slot-mint");
  await app.keyboard.press("left");
  await app.waitUntil(() => app.accessibility("id:slot-north")?.pressed === "true");
});
