import { open, test } from "nsh/test";
test("record the app VM result, including unsupported backends", async () => {
  const app = await open("./App.tsx");
  await app.waitFor("finished", { timeout: 45000 });
  console.log("F3_RESULT", JSON.stringify(app.texts()));
});
