import { execFileSync as exec } from "node:child_process";
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import pins from "./pins.json" with { type: "json" };
import { isolatedKoota } from "./isolated-koota.mjs";
import { writeTypeConfig } from "./type-config.mjs";
import { stageAudio } from "./audio-content.mjs";
const require = createRequire(import.meta.url),
  { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
const [app = "survey", target = "web", operation = "package", ...flags] = process.argv.slice(2);
if (
  !["survey", "relay"].includes(app) ||
  !["web", "ios", "ios-simulator", "macos"].includes(target) ||
  !["package", "test", "stage", "replay", "sandbox-physics"].includes(operation)
)
  throw Error(
    "usage: node scripts/nsh/build.mjs survey|relay web|macos|ios-simulator|ios [package|test|stage|replay|sandbox-physics] [NSH flags]"
  );
const cache = resolve(".nsh-cache"),
  source = resolve(`fixtures/nsh-conformance/${app}`),
  sandbox = operation === "sandbox-physics",
  replay = operation === "replay" || sandbox,
  stage = resolve(cache, sandbox ? "sandbox-apps" : replay ? "replay-apps" : "apps", target, app);
const plugin = resolve("native/gamekits-nsh"),
  web = target === "web";
mkdirSync(stage, { recursive: true });
// Cargo locks compilation, not the later nsh test processes that reopen the host binary.
// A physics-only host and the viewport host have the same filename in the shared target dir.
if (!web && process.platform === "darwin" && process.env.GAMEKITS_NSH_BUILD_LOCK !== cache) {
  exec(
    "/usr/bin/lockf",
    ["-k", resolve(cache, "native-build.lock"), process.execPath, ...process.argv.slice(1)],
    {
      env: { ...process.env, GAMEKITS_NSH_BUILD_LOCK: cache },
      stdio: "inherit"
    }
  );
  process.exit(0);
}
writeTypeConfig(cache);
if (!web) {
  copyFileSync("scripts/nsh/locks/native.nsh.lock", `${stage}/nsh.lock`);
  for (const folder of ["rust", "rust-describe"]) {
    const ws = `${stage}/.nsh/${folder}`;
    mkdirSync(ws, { recursive: true });
    copyFileSync("scripts/nsh/locks/Cargo.lock", `${ws}/Cargo.lock`);
  }
}
const rel = (file) => "./" + relative(stage, resolve(file));
const write = (path, data) =>
  writeFileSync(resolve(stage, path), JSON.stringify(data, null, 2) + "\n");
const manifest = JSON.parse(readFileSync(`${source}/app.json`));
const desktopServices = !replay && (web || target === "macos");
if (desktopServices) stageAudio(stage);
else writeFileSync(`${stage}/audio-content.ts`, "export const content = [];\n");
writeFileSync(`${stage}/no-services.ts`, "export const servicesProfile = undefined;\n");
const domain = await build({
  entryPoints: [
    sandbox
      ? "fixtures/nsh-conformance/sandbox/entry.ts"
      : replay
        ? "fixtures/nsh-conformance/probes/replay-entry.ts"
        : "fixtures/nsh-conformance/scene/game.ts"
  ],
  outfile: `${stage}/domain.js`,
  format: "esm",
  platform: "browser",
  target: "es2022",
  bundle: true,
  tsconfig: "tsconfig.base.json",
  alias: {
    "survey-physics": resolve(`scripts/nsh/profiles/physics.${web ? "web" : "native"}.ts`),
    "survey-services": desktopServices
      ? resolve(`scripts/nsh/profiles/services.${web ? "web" : "native"}.ts`)
      : `${stage}/no-services.ts`
  },
  external: ["gamekits-nsh", "survey-content", "crypto", "fs/promises", "path"],
  loader: { ".wgsl": "text" },
  define: { "process.env.NODE_ENV": '"production"' },
  inject:
    !web && (sandbox || desktopServices) ? [resolve("scripts/nsh/profiles/clone-data.ts")] : [],
  plugins: [isolatedKoota()],
  metafile: true,
  logLevel: "silent"
});
const alias = {
  "survey-content": "./audio-content.ts",
  "survey-domain": "./domain.js",
  "survey-replay": "./domain.js",
  "@gamekits/nsh-ui": rel("packages/nsh-ui/src/GameViewport.tsx"),
  "@gamekits/nsh-profile": rel(`scripts/nsh/profiles/${web ? "web" : "native"}.ts`)
};
const graph = await build({
  entryPoints: [replay ? "fixtures/nsh-conformance/probes/Replay.tsx" : `${source}/App.tsx`],
  bundle: true,
  write: false,
  metafile: true,
  jsx: "preserve",
  format: "esm",
  platform: "browser",
  external: ["nsh", "nsh/*", "gamekits-nsh", "crypto", "fs/promises", "path"],
  loader: { ".wav": "file" },
  outdir: stage,
  alias: Object.fromEntries(Object.entries(alias).map(([k, v]) => [k, resolve(stage, v)]))
});
for (const path of [...Object.keys(domain.metafile.inputs), ...Object.keys(graph.metafile.inputs)])
  if (/(?:^|\/)(react(-dom)?|egui|wgpu-native-demo)(?:\/|$)/.test(path))
    throw Error(`Forbidden UI dependency: ${path}`);
write("graph.json", { domain: domain.metafile, ui: graph.metafile });
const native = web
  ? {}
  : {
      features: replay ? [] : [...new Set([...(manifest.features ?? []), "shader"])],
      dependencies: {
        ...manifest.dependencies,
        "gamekits-nsh": {
          path: rel(plugin),
          features: replay
            ? ["physics-rapier"]
            : [
                "viewport-wgpu",
                "physics-rapier",
                ...(desktopServices ? ["pcm-output", "slot-files"] : [])
              ]
        }
      }
    };
write("nsh.json", {
  ...manifest,
  ...(desktopServices && !web && process.env.NSH_F4_DATA_DIR
    ? { dataDir: resolve(process.env.NSH_F4_DATA_DIR) }
    : {}),
  ...(replay ? { id: "org.gamekits.rapierreplay", name: "RapierReplay" } : {}),
  nsh: "=0.9.0",
  resolve: { alias },
  ...native,
  capabilities: {
    ...manifest.capabilities,
    ...(desktopServices
      ? {
          audio: true,
          ...(!web
            ? {
                fs: {
                  read: ["${dataDir}/field-instrument"],
                  write: ["${dataDir}/field-instrument"]
                }
              }
            : {})
        }
      : {}),
    windows: manifest.capabilities?.windows ?? true,
    ...(web
      ? {
          host: [
            ...new Set([
              ...(manifest.capabilities?.host ?? []),
              "viewport.open",
              "viewport.frame",
              "viewport.close"
            ])
          ]
        }
      : {})
  },
  ...(web ? { web: { ...manifest.web, host: "./web-host.js" } } : {})
});
writeFileSync(
  `${stage}/App.tsx`,
  `import ${JSON.stringify(replay ? "./Replay.tsx" : rel(`${source}/App.tsx`))};\n`
);
if (web) copyFileSync("scripts/nsh/profiles/web-host.js", `${stage}/web-host.js`);
if (existsSync("fixtures/nsh-conformance/scene/controls.test.tsx"))
  copyFileSync("fixtures/nsh-conformance/scene/controls.test.tsx", `${stage}/controls.test.tsx`);
if (replay) {
  const dir = "fixtures/nsh-conformance/probes";
  for (const f of ["Replay.tsx", "replay.test.tsx"]) copyFileSync(`${dir}/${f}`, `${stage}/${f}`);
  copyFileSync(process.env.RAPIER_INCOMING || `${dir}/incoming.json`, `${stage}/incoming.json`);
}
const bin = process.env.NSH_BIN || resolve(cache, "release/nsh/bin/nsh");
const env = {
  ...process.env,
  NSH_HOME: resolve(cache, "home"),
  NSH_CACHE: resolve(cache, "cli-cache"),
  CARGO_TARGET_DIR: resolve(cache, "target"),
  CARGO_HOME: resolve(cache, "cargo")
};
env.CARGO_BUILD_JOBS = process.env.CARGO_BUILD_JOBS || "3";
env.RAYON_NUM_THREADS = process.env.RAYON_NUM_THREADS || "3";
// The upstream runner profile strips proc-macro metadata on this Apple toolchain (E0463).
// Conformance artifacts keep symbols; this is not a release-performance profile.
env.CARGO_PROFILE_RUNNER_STRIP = "none";
env.CARGO_PROFILE_RUNNER_LTO = "off";
env.CARGO_PROFILE_RUNNER_CODEGEN_UNITS = "16";
env.CARGO_PROFILE_RUNNER_OPT_LEVEL = "1";
const rust = resolve(cache, "rustup/toolchains/1.97.0-aarch64-apple-darwin/bin");
if (!web && existsSync(rust)) env.PATH = `${rust}:${env.PATH}`;
if (!exec(bin, ["--version"], { encoding: "utf8" }).includes(`(${pins.release.slice(0, 7)})`))
  throw Error("NSH SHA does not match lock");
console.log({ stage, app, target, operation });
if (operation !== "stage")
  exec(
    bin,
    operation === "package"
      ? ["package", ".", "--target", target, "--out", resolve(cache, `out/${target}`), ...flags]
      : [
          "test",
          replay ? "replay.test.tsx" : "controls.test.tsx",
          "--target",
          target === "ios-simulator" ? "ios" : target,
          ...flags
        ],
    { cwd: stage, env, stdio: "inherit" }
  );
