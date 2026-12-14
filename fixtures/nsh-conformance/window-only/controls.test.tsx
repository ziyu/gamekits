import { open, test } from "nsh/test";

test("a window receives input without a plugin", async () => {
  const app = await open("./App.tsx");
  await app.press("id:count");
  await app.waitFor("Count 1");
});
