// Exercise the same GameKits backend factories inside the native app VM and browser app realm.
import { execFileSync as exec } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { recastWasm, stageRecastAot } from "./recast-aot.mjs";
const require = createRequire(import.meta.url),
  { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
const [entry, target] = process.argv.slice(2);
const external = entry?.endsWith(".ts");
if ((!external && !["wasm", "recast-aot"].includes(entry)) || !["native", "web"].includes(target))
  throw Error("probe.mjs wasm|recast-aot|<recast-probe.ts> native|web");
const mode = external ? basename(entry, extname(entry)) : entry;
const cache = resolve(".nsh-cache"),
  stage = join(cache, "probes", mode, target),
  src = resolve("fixtures/nsh-conformance/probes");
mkdirSync(stage, { recursive: true });
for (const file of [
  recastWasm,
  ...["2d", "3d"].map(
    (d) =>
      `packages/physics-rapier${d}/node_modules/@dimforge/rapier${d}-compat/dist/rapier_wasm${d}_bg.wasm`
  )
])
  console.log("WASM SHA256", createHash("sha256").update(readFileSync(file)).digest("hex"), file);
const useAot = mode === "recast-aot" || (external && target === "native");
const aot = useAot ? stageRecastAot(stage) : undefined;
if (aot) console.log("Recast AOT", aot.metadata);
const list =
  mode === "wasm"
    ? `[['2d',()=>rapier('2d')],['3d',()=>rapier('3d')],['recast',recast]]`
    : `[['recast',recast]]`;
await build({
  stdin: {
    contents: external
      ? `export {default as run} from ${JSON.stringify(resolve(entry))};`
      : `${mode === "wasm" ? "import {rapier} from './physics';" : ""}import {recast} from './navigation';
export async function run(){const out={WebAssembly:typeof WebAssembly,TextDecoder:typeof TextDecoder,atob:typeof atob,typed:typeof Float32Array,results:{}};
for(const [name,probe] of ${list}){try{let result;const costs=[];for(let i=0;i<20;i++){const start=performance.now();const next=await probe();costs.push(performance.now()-start);if(i&&JSON.stringify(next)!==JSON.stringify(result))throw Error('session drift');result=next;}out.results[name]={sessions:20,result,p95ms:costs.sort((a,b)=>a-b)[18]};}catch(e){out.results[name]={error:String(e),cause:e.details?.cause??e.cause?.message};}}return out;}`,
    resolveDir: src
  },
  alias: aot?.alias,
  inject: target === "native" ? [resolve("scripts/nsh/profiles/clone-data.ts")] : [],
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
const bin = process.env.NSH_BIN || join(cache, "release/nsh/bin/nsh"),
  env = { ...process.env, NSH_HOME: join(cache, "home"), NSH_CACHE: join(cache, "cli-cache") };
exec(
  bin,
  target === "native"
    ? [
        "test",
        "probe.test.tsx",
        ...(process.platform === "linux" ? ["--target", "linux"] : []),
        "-v"
      ]
    : ["package", ".", "--target", "web", "--out", join(cache, "out/web", mode)],
  { cwd: stage, env, stdio: "inherit" }
);
