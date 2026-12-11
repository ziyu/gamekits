import { open, test } from "nsh/test";
test("collect the real app VM replay", async () => {
  const app = await open("./Replay.tsx");
  await app.waitFor("complete", { timeout: 14000 });
  const json = app.texts().find((t) => t.startsWith('{"seed":'));
  if (!json) throw Error("Missing rendered replay");
  for (let i = 0; i < json.length; i += 1500)
    console.log("GAMEKITS_RAPIER", i, json.slice(i, i + 1500));
});
