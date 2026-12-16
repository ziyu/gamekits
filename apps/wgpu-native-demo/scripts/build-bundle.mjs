import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(scriptDir, "..");
const repoRoot = resolve(appRoot, "../..");
const entryPoint = resolve(appRoot, "native/ts/entry-native.ts");
const outDir = resolve(appRoot, "dist");

const tsconfigBase = JSON.parse(readFileSync(resolve(repoRoot, "tsconfig.base.json"), "utf8"));
const paths = tsconfigBase.compilerOptions?.paths ?? {};
const aliases = Object.entries(paths)
  .map(([specifier, targets]) => ({
    find: specifier,
    replacement: resolve(repoRoot, targets[0])
  }))
  // Match longer subpath specifiers (e.g. @gamekits/audio-core/backend) before base package names.
  .sort((a, b) => b.find.length - a.find.length);

mkdirSync(dirname(resolve(outDir, "game-bundle.js")), { recursive: true });

await build({
  configFile: false,
  root: appRoot,
  logLevel: "warn",
  resolve: {
    alias: aliases
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production")
  },
  build: {
    outDir,
    emptyOutDir: true,
    target: "es2022",
    minify: false,
    sourcemap: false,
    lib: {
      entry: entryPoint,
      name: "GameKitsWgpuNativeDemo",
      formats: ["iife"],
      fileName: () => "game-bundle.js"
    }
  }
});

console.log(`Built JS bundle: ${resolve(outDir, "game-bundle.js")}`);
