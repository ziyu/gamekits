import { expect, open, test } from "nsh/test";

test("HUD actions do not pick; selecting the mesh highlights it exactly once", async () => {
  const app = await open("./App.tsx");
  await app.press("id:pause");
  await app.waitFor("继续");
  await app.press("id:color");
  await app.waitFor("珊瑚");
  expect(app.shows("操作 0   /   待命")).toBe(true);
  await app.press("id:stage");
  await app.waitFor("已选中 · 航标");
  expect(app.texts().some((text) => text.includes("3D 射线 beacon.shell"))).toBe(true);
  expect(app.shows("操作 1   /   待命")).toBe(true);
  await app.screenshot("selected.png");
  await app.press("id:pause");
  await app.waitFor("暂停");
});

test("a note reaches the modal, not the stage", async () => {
  const app = await open("./App.tsx");
  await app.press("id:stage");
  await app.type("id:note", "中文航标");
  await app.press("id:inspect");
  await app.waitFor("航行记录");
  expect(app.shows("中文航标")).toBe(true);
  await app.press("id:close");
  await app.waitFor("操作 1   /   待命");
});

test("unmount and reconnect one session without leaking the old selection", async () => {
  const app = await open("./App.tsx");
  await app.press("id:stage");
  await app.press("id:color");
  await app.press("id:disconnect");
  await app.waitFor("重新接入");
  expect(app.shows("id:stage")).toBe(false);
  await app.press("id:connect");
  await app.waitFor("操作 0   /   待命");
  expect(app.shows("青瓷")).toBe(true);
});
