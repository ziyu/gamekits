import { open, test } from "nsh/test";

test("F4 macOS real device audio calibration", async () => {
  const app = await open("./App.tsx");
  await app.press("id:field");
  await app.waitFor("观测工作台");
  await app.press("id:sound-calibrate");
  await app.waitFor("校准结束", { timeout: 26000 });
  await app.press("id:field-close");
  await app.press("id:disconnect");
  await app.waitFor("重新接入");
});
