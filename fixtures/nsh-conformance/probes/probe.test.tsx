import { open, test } from "nsh/test";
test("record the app VM result, including unsupported backends", async () => {
  const app = await open("./App.tsx");
  await app.waitFor("finished", { timeout: 45000 });
  const texts = app.texts();
  console.log("F3_RESULT", JSON.stringify(texts));
  const payload = texts.find((text) => text.startsWith("{"));
  if (!payload) throw Error("Missing probe result");
  const result = JSON.parse(payload);
  if (result.fatal !== undefined) throw Error(result.fatal);
}, 90000);
