import { execFileSync as exec } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

const require = createRequire(import.meta.url);
const recast = createRequire(
  require.resolve("recast-navigation", { paths: [resolve("packages/navigation-recast")] })
);
const recastCore = createRequire(recast.resolve("@recast-navigation/core"));
const glue = recastCore.resolve("@recast-navigation/wasm/wasm");
export const recastWasm = resolve(dirname(glue), "recast-navigation.wasm.wasm");

export function stageRecastAot(stage) {
  const wasm2js = process.env.BINARYEN_WASM2JS || "wasm2js";
  const version = exec(wasm2js, ["--version"], { encoding: "utf8" }).trim();
  if (!/^wasm2js version 133(?:\s|$)/.test(version)) {
    throw new Error(`Expected Binaryen wasm2js 133, found ${version}`);
  }
  const asm = resolve(stage, "recast-aot.js");
  exec(wasm2js, [recastWasm, "--all-features", "--emscripten", "-O1", "-o", asm]);
  writeFileSync(asm, "\nexport { instantiate };\n", { flag: "a" });
  const loader = resolve(stage, "recast-aot-loader.js");
  // Emscripten owns the JS bindings and memory views for both kernels.
  writeFileSync(
    loader,
    `import glue from ${JSON.stringify(glue)};
import { instantiate } from "./recast-aot.js";
export default () => glue({
  instantiateWasm(imports, receive) {
    receive({ exports: instantiate(imports) });
  }
});
`
  );
  return {
    alias: { "@recast-navigation/wasm": loader },
    metadata: {
      version,
      wasmSha256: createHash("sha256").update(readFileSync(recastWasm)).digest("hex"),
      kernelSha256: createHash("sha256").update(readFileSync(asm)).digest("hex")
    }
  };
}
