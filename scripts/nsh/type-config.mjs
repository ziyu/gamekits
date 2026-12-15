import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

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
    "@gamekits/devtools-ui/nsh": ["packages/devtools-ui/src/nsh/index.ts"],
    ...Object.fromEntries(Object.entries(profiles).map(([key, path]) => [key, [path]])),
    ...(plan.domainEntry ? { "@app/domain": [plan.domainEntry] } : {}),
    ...Object.fromEntries(
      Object.entries(assets)
        .filter(([, path]) => path.endsWith(".json"))
        .map(([key, path]) => [key, [resolve(stage, path)]])
    )
  });
  const files = [
    sdk + "/nsh/globals.d.ts",
    resolve(stage, "App.tsx"),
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
