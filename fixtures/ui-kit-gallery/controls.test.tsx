import { expect, open, test } from "nsh/test";

const desktop = { width: 1160, height: 800 };

test("switching theme preserves the controlled field and a single live subtree", async () => {
  const app = await open("./App.tsx", desktop);
  await app.type("id:name", "Cedar");
  await app.waitFor("Preview Cedar.kit");
  await app.press("id:theme");
  await app.waitFor("gamekits-light");
  expect(app.count("id:name")).toBe(1);
  await app.press("id:save");
  await app.waitFor("Saved Cedar");
  await app.press("id:name-clear");
  await app.waitFor("Preview untitled.kit");
});

test("mixed state, disabled actions and controlled stepping", async () => {
  const app = await open("./App.tsx", desktop);
  expect(app.accessibility("id:busy")).toMatchObject({
    role: "button",
    busy: true,
    disabled: true
  });
  expect(app.accessibility("id:disabled")).toMatchObject({ disabled: true });
  expect(app.accessibility("id:all")).toMatchObject({ role: "checkbox", checked: "mixed" });
  await app.press("id:all");
  await app.waitFor("All scenes");
  await app.press("id:quality-inc");
  await app.waitFor("66%");
  await app.waitFor("66% quality");
  await app.press("id:live");
  expect(app.accessibility("id:quality-inc")).toMatchObject({ disabled: true });
});

test("radio arrows skip unavailable items and tabs move with the keyboard", async () => {
  const app = await open("./App.tsx", desktop);
  await app.keyboard.press("tab");
  await app.keyboard.press("right");
  await app.waitFor("id:scenes-alpha");
  await app.keyboard.press("right");
  await app.waitFor("id:open-alert");
  await app.keyboard.press("left");
  await app.keyboard.press("left");
  await app.waitFor("id:target");
  await app.press("id:target");
  await app.waitFor("Remote");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitFor("Target cloud");
  await app.keyboard.press("shift+tab");
  await app.keyboard.press("right");
  await app.waitFor("Mode cloud");
});

test("confirmation cancellation, keyboard restoration and dismissible notifications", async () => {
  const app = await open("./App.tsx", desktop);
  await app.keyboard.press("tab");
  await app.keyboard.press("right");
  await app.keyboard.press("right");
  await app.waitFor("id:open-alert");
  await app.keyboard.press("tab");
  await app.keyboard.press("tab");
  await app.keyboard.press("tab");
  await app.keyboard.press("enter");
  await app.waitFor("id:alert-cancel");
  await app.keyboard.press("tab");
  await app.keyboard.press("tab");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:alert-confirm"));
  expect(app.texts()).not.toContain("Removed");
  await app.keyboard.press("enter");
  await app.waitFor("id:alert-confirm");
  await app.press("id:alert-confirm");
  await app.waitFor("Removed");
  await app.press("id:notify-error");
  await app.waitFor("New error");
  await app.press("id:toast-1-dismiss");
  await app.waitUntil(() => !app.shows("New error"));
});

test("custom cells and dialog headers retain selection and keyboard focus", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:section-data");
  await app.waitFor("18 in scene");
  await app.press("id:scenes-beta");
  await app.waitFor("Selected Harbor");
  await app.press("id:section-feedback");
  await app.press("id:open-modal");
  await app.waitFor("Passed");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:done"));
  await app.keyboard.press("enter");
  await app.waitFor("id:dismiss-report");
  await app.press("id:dismiss-report");
  await app.waitUntil(() => !app.shows("id:done"));
});

for (const theme of ["dark", "light"]) {
  test(`restore and scroll Team to the last actionable row (${theme})`, async () => {
    const app = await open("./App.tsx", desktop);
    if (theme === "light") await app.press("id:theme");
    await app.press("id:restore-name");
    await app.waitFor("Preview Untitled.kit");
    await app.press("id:section-data");
    const box = app.layout("id:team-list");
    expect(box?.height).toBe(140);
    await app.scroll("id:team-list", 180);
    await app.press("id:team-list >> label:Summit");
    await app.waitFor("Selected Summit");
  });
}
