// Exercise the same GameKits backend factories inside the native app VM and browser app realm.
import { execFileSync as exec } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
const require = createRequire(import.meta.url),
  { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
const [mode, target] = process.argv.slice(2);
if (!["wasm", "recast-aot"].includes(mode) || !["native", "web"].includes(target))
  throw Error("probe.mjs wasm|recast-aot native|web");
const cache = resolve(".nsh-cache"),
  stage = join(cache, "probes", mode, target),
  src = resolve("fixtures/nsh-conformance/probes");
mkdirSync(stage, { recursive: true });
const rwasm = createRequire(
  createRequire(
    require.resolve("recast-navigation", { paths: [resolve("packages/navigation-recast")] })
  ).resolve("@recast-navigation/core")
).resolve("@recast-navigation/wasm/wasm");
const binary = join(dirname(rwasm), "recast-navigation.wasm.wasm");
for (const file of [
  binary,
  ...["2d", "3d"].map(
    (d) =>
      `packages/physics-rapier${d}/node_modules/@dimforge/rapier${d}-compat/dist/rapier_wasm${d}_bg.wasm`
  )
])
  console.log("WASM SHA256", createHash("sha256").update(readFileSync(file)).digest("hex"), file);
const alias = {};
if (mode === "recast-aot") {
  if (!exec("wasm2js", ["--version"], { encoding: "utf8" }).includes("version 133"))
    throw Error("This fallback is pinned to Binaryen 133");
  const asm = join(stage, "asm.js");
  exec("wasm2js", [binary, "--all-features", "--emscripten", "-O1", "-o", asm]);
  writeFileSync(asm, "\nexport {instantiate};\n", { flag: "a" });
  alias["@recast-navigation/wasm"] = join(stage, "loader.js");
  // Official Emscripten instantiateWasm callback; no global WebAssembly polyfill or second VM.
  writeFileSync(
    alias["@recast-navigation/wasm"],
    `import glue from ${JSON.stringify(rwasm)};import {instantiate} from './asm.js';export default ()=>glue({instantiateWasm:(imports,receive)=>receive({exports:instantiate(imports)})});`
  );
}
const list =
  mode === "wasm"
    ? `[['2d',()=>rapier('2d')],['3d',()=>rapier('3d')],['recast',recast]]`
    : `[['recast',recast]]`;
await build({
  stdin: {
    contents: `${mode === "wasm" ? "import {rapier} from './physics';" : ""}import {recast} from './navigation';
export async function run(){const out={WebAssembly:typeof WebAssembly,TextDecoder:typeof TextDecoder,atob:typeof atob,typed:typeof Float32Array,results:{}};
for(const [name,probe] of ${list}){try{let result;const costs=[];for(let i=0;i<20;i++){const start=performance.now();const next=await probe();costs.push(performance.now()-start);if(i&&JSON.stringify(next)!==JSON.stringify(result))throw Error('session drift');result=next;}out.results[name]={sessions:20,result,p95ms:costs.sort((a,b)=>a-b)[18]};}catch(e){out.results[name]={error:String(e),cause:e.details?.cause??e.cause?.message};}}return out;}`,
    resolveDir: src
  },
  alias,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  tsconfig: "tsconfig.base.json",
  outfile: join(stage, "probe.js"),
  minify: true
});
for (const f of ["probe.test.tsx", "App.tsx"]) copyFileSync(join(src, f), join(stage, f));
writeFileSync(
  join(stage, "nsh.json"),
  JSON.stringify({ name: "Probe", id: "org.gamekits.wasmprobe", version: "0.1.0", build: 1 })
);
const bin = join(cache, "release/nsh/bin/nsh"),
  env = { ...process.env, NSH_HOME: join(cache, "home"), NSH_CACHE: join(cache, "cli-cache") };
exec(
  bin,
  target === "native"
    ? ["test", "probe.test.tsx", "-v"]
    : ["package", ".", "--target", "web", "--out", join(cache, "out/web", mode)],
  { cwd: stage, env, stdio: "inherit" }
);
