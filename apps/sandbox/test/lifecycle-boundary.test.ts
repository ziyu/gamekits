import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("leaves NSH window events, AppHost transitions and the frame clock to the framework", () => {
  const source = fileURLToPath(new URL("../src/", import.meta.url));
  const forbidden =
    /\b(?:lifecycle|windowState)\s*\(|\b(?:requestAnimationFrame|cancelAnimationFrame|bootCount|startCount|stopCount|disposeCount|activeSessions|labLifecycle|useLabSession|onLifecycleEvent|lifecycleLog)\b|\b\w*host\s*\??\.\s*(?:boot|start|stop|dispose|tick)\b/i;
  const violations = readdirSync(source, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/.test(path))
    .filter((path) => forbidden.test(readFileSync(join(source, path), "utf8")));
  expect(violations).toEqual([]);
});
