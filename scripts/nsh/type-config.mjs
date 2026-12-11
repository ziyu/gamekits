import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// NSH owns its generated declarations. Resolve shared source packages with the existing workspace paths.
export function writeTypeConfig(cache) {
  const paths = JSON.parse(readFileSync("tsconfig.base.json")).compilerOptions.paths;
  const types = ".nsh-cache/apps/web/survey/.nsh/types";
  Object.assign(paths, {
    nsh: [`${types}/nsh/index.d.ts`],
    "nsh/*": [`${types}/nsh/*.d.ts`],
    "gamekits-nsh": [".nsh-cache/apps/macos/survey/.nsh/types/gamekits-nsh.d.ts"],
    "@gamekits/nsh-ui": ["packages/nsh-ui/src/GameViewport.tsx"],
    "@gamekits/nsh-profile": ["scripts/nsh/profiles/web.ts"],
    "survey-physics": ["scripts/nsh/profiles/physics.web.ts"],
    "survey-services": ["scripts/nsh/profiles/services.web.ts"],
    "fs/promises": [".nsh-cache/apps/macos/survey/.nsh/types/fs/promises.d.ts"],
    "survey-replay": ["fixtures/nsh-conformance/probes/replay-entry.ts"],
    "survey-domain": ["fixtures/nsh-conformance/scene/game.ts"]
  });
  writeFileSync(
    resolve(cache, "types.json"),
    JSON.stringify(
      {
        extends: "../tsconfig.base.json",
        compilerOptions: {
          baseUrl: "..",
          jsx: "preserve",
          jsxImportSource: "nsh",
          composite: false,
          noEmit: true,
          paths
        },
        files: [`../${types}/nsh/globals.d.ts`, "../fixtures/nsh-conformance/shaders.d.ts"]
      },
      null,
      2
    )
  );
}
