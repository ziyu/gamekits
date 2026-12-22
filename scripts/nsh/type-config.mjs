import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import kit from "../../packages/ui-kit/package.json" with { type: "json" };

// An app, target and mode share the SDK declarations produced in their own staging directory.
export function writeTypeConfig(stage, plan, profiles, assets) {
  const base = resolve("tsconfig.base.json");
  const paths = JSON.parse(readFileSync(base, "utf8")).compilerOptions.paths;
  const sdk = resolve(stage, ".nsh/types");
  Object.assign(paths, {
    nsh: [sdk + "/nsh/index.d.ts"],
    "nsh/*": [sdk + "/nsh/*.d.ts"],
    "gamekits-nsh": [sdk + "/gamekits-nsh.d.ts"],
    "fs/promises": [sdk + "/fs/promises.d.ts"],
    "@gamekits/nsh-ui": ["packages/nsh-ui/src/index.ts"],
    ...Object.fromEntries(Object.entries(profiles).map(([key, path]) => [key, [path]])),
    ...(plan.domainEntry ? { "@app/domain": [plan.domainEntry] } : {}),
    ...Object.fromEntries(
      Object.entries(assets)
        .filter(([, path]) => path.endsWith(".json"))
        .map(([key, path]) => [key, [resolve(stage, path)]])
    )
  });
  const checks = [];
  for (const [key, declaration] of Object.entries(kit.imports)) {
    if (!profiles[key]) continue;
    const contract = JSON.stringify(
      resolve("packages/ui-kit", declaration.types.replace(/\.d\.ts$/, ""))
    );
    const expected =
      key === "#ui-sessions" && !plan.runtime.viewport
        ? "Omit<typeof import(" + contract + '), "ViewportImage" | "GameViewport">'
        : "typeof import(" + contract + ")";
    const name = key.slice(4);
    checks.push(
      "import * as " + name + " from " + JSON.stringify(key) + ";",
      name + " satisfies " + expected + ";"
    );
  }
  const bindingCheck = resolve(stage, "binding-check.ts");
  writeFileSync(bindingCheck, checks.join("\n") + "\n");
  const files = [
    sdk + "/nsh/globals.d.ts",
    resolve("scripts/nsh/profiles/ui-host.d.ts"),
    resolve(stage, "App.tsx"),
    bindingCheck,
    ...(plan.runtime.viewport ? [resolve("scripts/nsh/profiles/viewport-host.d.ts")] : []),
    ...Object.entries(profiles)
      .filter(([key]) => key.startsWith("#ui-"))
      .map(([, path]) => path),
    ...plan.declarations,
    ...plan.probes,
    plan.domainEntry,
    plan.testEntry
  ].filter(Boolean);
  writeFileSync(
    resolve(stage, "types.json"),
    JSON.stringify(
      {
        extends: base,
        compilerOptions: {
          jsx: "preserve",
          jsxImportSource: "@gamekits/ui-kit",
          composite: false,
          allowImportingTsExtensions: true,
          noEmit: true,
          paths
        },
        files
      },
      null,
      2
    )
  );
}
