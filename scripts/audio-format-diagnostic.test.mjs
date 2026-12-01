import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

test("temporary: capture exact Oxfmt output for the two remaining PR files", () => {
  const paths = [
    "packages/audio-core/test/backend/web-audio-backend.test.ts",
    "packages/audio-core/test/composition/spatial-mix.test.ts"
  ];
  const temp = mkdtempSync(join(process.cwd(), ".audio-format-diagnostic-"));
  try {
    const copies = paths.map((path) => {
      const copy = join(temp, basename(path));
      copyFileSync(path, copy);
      return copy;
    });
    execFileSync("corepack", ["pnpm", "exec", "oxfmt", "--write", ...copies], {
      stdio: "inherit"
    });
    execFileSync("corepack", ["pnpm", "exec", "oxfmt", "--check", ...copies], {
      stdio: "inherit"
    });
    for (let i = 0; i < paths.length; i++) {
      console.log("AUDIO_FORMAT_RESULT " + JSON.stringify({
        path: paths[i],
        content: readFileSync(copies[i], "utf8")
      }));
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
