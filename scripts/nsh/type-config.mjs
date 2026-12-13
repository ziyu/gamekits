import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// NSH owns its generated declarations. Resolve shared source packages with the existing workspace paths.
export function writeTypeConfig(cache) {
  const paths = JSON.parse(readFileSync("tsconfig.base.json")).compilerOptions.paths;
  const webTypes = existsSync(resolve(cache, "apps/web/sandbox/.nsh/types/nsh/index.d.ts"))
    ? ".nsh-cache/apps/web/sandbox/.nsh/types"
    : ".nsh-cache/apps/web/survey/.nsh/types";
  const nativeTarget = process.platform === "linux" ? "linux" : "macos";
  const nativeRoot = `apps/${nativeTarget}`;
  const nativeTypes = existsSync(resolve(cache, nativeRoot, "sandbox/.nsh/types/gamekits-nsh.d.ts"))
    ? `.nsh-cache/${nativeRoot}/sandbox/.nsh/types`
    : `.nsh-cache/${nativeRoot}/survey/.nsh/types`;
  Object.assign(paths, {
    nsh: [`${webTypes}/nsh/index.d.ts`],
    "nsh/*": [`${webTypes}/nsh/*.d.ts`],
    "gamekits-nsh": [`${nativeTypes}/gamekits-nsh.d.ts`],
    "@gamekits/nsh-ui": ["packages/nsh-ui/src/index.ts"],
    "@gamekits/nsh-ui/input": ["packages/nsh-ui/src/input/nsh-input-source.ts"],
    "@gamekits/devtools-ui/nsh": ["packages/devtools-ui/src/nsh/index.ts"],
    "@gamekits/nsh-profile": ["scripts/nsh/profiles/web.ts"],
    "@gamekits/nsh-profile/wgpu": ["scripts/nsh/profiles/wgpu.web.ts"],
    "@gamekits/nsh-profile/physics": ["scripts/nsh/profiles/physics.web.ts"],
    "@gamekits/nsh-profile/services": ["scripts/nsh/profiles/services.web.ts"],
    "@gamekits/nsh-profile/launch": ["scripts/nsh/profiles/launch.ts"],
    "@gamekits/nsh-profile/save": ["scripts/nsh/profiles/save.web.ts"],
    "@gamekits/nsh-profile/text-export": ["scripts/nsh/profiles/text-export.web.ts"],
    "sandbox-domain": ["apps/sandbox/src/nsh/domain.ts"],
    "survey-services": ["scripts/nsh/profiles/services.web.ts"],
    "fs/promises": [`${nativeTypes}/fs/promises.d.ts`],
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
        files: [`../${webTypes}/nsh/globals.d.ts`, "../fixtures/nsh-conformance/shaders.d.ts"]
      },
      null,
      2
    )
  );
}
