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
  expect(app.accessibility("id:slot-tonic")).toMatchObject({ pressed: "true" });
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

for (const method of ["drag", "keyboard"]) {
  test(method + " keeps the moved supply selected and focused", async () => {
    const app = await open("./ReviewProbe.tsx", desktop);
    await app.press("id:moves");
    const source = app.layout("id:slot-tonic")!,
      destination = app.layout("id:slot-north")!;
    if (method === "drag") {
      await app.drag("id:slot-tonic", { x: destination.x - source.x, y: 0 });
    } else {
      await app.press("id:slot-tonic");
      await app.keyboard.press("m");
      await app.keyboard.press("right");
      await app.keyboard.press("m");
    }
    await app.waitFor("Commands pack.move");
    expect(app.layout("id:slot-tonic")?.x).toBe(destination.x);
    expect(app.accessibility("id:slot-tonic")).toMatchObject({ pressed: "true" });
    await app.keyboard.press("m");
    await app.waitFor("Carrying Ember tonic");
    await app.press("id:use");
    await app.waitFor("Consume one Ember tonic.");
    await app.press("id:use-dialog-confirm");
    await app.waitFor("Commands pack.move,pack.use");
    await app.waitFor("Ready in 2 turns");
  });
}

test("keyed production actions update their accessible label and lifetime", async () => {
  const app = await open("./ReviewProbe.tsx", desktop);
  await app.press("id:actions");
  await app.press("id:rest");
  await app.press("id:sort");
  await app.press("id:next");
  await app.waitFor("Waiting");
  expect(app.accessibility("id:rest")).toMatchObject({ name: "Waiting", disabled: true });
  expect(app.shows("id:sort")).toBe(false);
  await app.press("id:next");
  await app.waitFor("Resume");
  expect(app.enabled("id:rest")).toBe(true);
  await app.press("id:rest");
  await app.waitFor("Commands rest,sort,rest");
  await app.press("id:next");
  await app.waitUntil(() => !app.shows("id:rest"));
});

for (const mode of ["table", "custom"]) {
  test(mode + " sorts and navigates without a selection callback", async () => {
    const app = await open("./ReviewProbe.tsx", desktop);
    await app.press("id:" + mode);
    await app.waitFor("Name");
    await app.press("Name");
    await app.keyboard.press("tab");
    await app.keyboard.press("down");
    await app.waitUntil(() => app.accessibility("id:supplies-B")?.selected === true);
    await app.press("Name");
    expect(app.accessibility("id:supplies-B")?.selected).toBe(true);
  });
}

for (const removeParent of [false, true]) {
  test("dialogs restore a live trigger with parent removed=" + removeParent, async () => {
    const app = await open("./ReviewProbe.tsx", desktop);
    await app.press("id:dialogs");
    await app.press("id:launcher");
    await app.press("id:open-b");
    if (removeParent) await app.press("id:remove-a");
    await app.waitFor("Scope modal");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:remove-a"));
    if (!removeParent) {
      await app.keyboard.press("enter");
      await app.waitFor("id:remove-a");
      await app.keyboard.press("escape");
      await app.waitUntil(() => !app.shows("id:remove-a"));
      await app.keyboard.press("escape");
    }
    await app.waitFor("Scope none");
    await app.keyboard.press("enter");
    await app.waitFor("id:open-b");
  });
}
