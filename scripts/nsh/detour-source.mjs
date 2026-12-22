import { execFileSync as exec } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { resolve } from "node:path";

// recast-navigation-js 0.43.1 (8769e8b9), packages/recast-navigation-wasm/build.sh.
const revision = "599fd0f023181c0a484df2a18cf1d75a3553852e";
const archiveSha256 = "d5817c19703f69e559690d92c042b436c97835bc0969b45184c13dd60b233ece";
const wasmSha256 = "008696e1a67df34aa3c830417a520034a2a358c838fc631084681f7f8f1f7a38";

export function stageDetourSource(cache, actualWasmSha256) {
  if (actualWasmSha256 !== wasmSha256) {
    throw Error("The Recast WASM pin changed. Verify and update the matching Detour source pin.");
  }
  const tools = resolve(cache, "tools");
  mkdirSync(tools, { recursive: true });
  const supplied = process.env.GAMEKITS_DETOUR_ARCHIVE;
  const archive = supplied || resolve(tools, `recastnavigation-${revision}.tar.gz`);
  if (!supplied && !existsSync(archive)) {
    exec(
      "curl",
      [
        "-fL",
        "--remove-on-error",
        "--retry",
        "2",
        `https://codeload.github.com/isaac-mason/recastnavigation/tar.gz/${revision}`,
        "-o",
        archive
      ],
      { stdio: "inherit" }
    );
  }
  if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== archiveSha256) {
    throw Error(`Wrong Detour source digest: ${archive}`);
  }
  const source = resolve(tools, `recastnavigation-${revision}`);
  if (!existsSync(source)) {
    const extracting = mkdtempSync(resolve(tools, "detour-"));
    try {
      exec("tar", ["xzf", archive, "-C", extracting]);
      renameSync(resolve(extracting, `recastnavigation-${revision}`), source);
    } finally {
      rmSync(extracting, { recursive: true, force: true });
    }
  }
  return {
    source,
    metadata: {
      revision,
      archiveSha256,
      wasmSha256,
      polyRefBits: 32,
      cxx: ["-std=c++17", "-O3", "-ffp-contract=off"]
    },
    projectionPlugin: {
      name: "nsh-detour-projection",
      setup(plugin) {
        const module = resolve(
          "packages/navigation-recast/src/runtime/create-recast-navigation-backend-runtime.ts"
        );
        plugin.onResolve({ filter: /^\.\.\/search\/field-projection$/ }, ({ importer }) =>
          importer === module
            ? { path: resolve("scripts/nsh/profiles/detour.native.ts") }
            : undefined
        );
      }
    }
  };
}
