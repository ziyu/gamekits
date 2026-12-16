import { open, test } from "nsh/test";

test("gravity moves the ball for half a second", async () => {
  const app = await open("./App.tsx");
  await app.press("id:drop");
  await app.waitUntil(() => app.texts().some((text) => Number(text) > 0.69 && Number(text) < 0.77));
});
