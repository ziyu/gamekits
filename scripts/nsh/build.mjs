import { execFileSync as exec, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { basename, relative, resolve } from "node:path";
import pins from "./pins.json" with { type: "json" };
import { isolatedKoota } from "./isolated-koota.mjs";
import { writeTypeConfig } from "./type-config.mjs";
import { stageAudio } from "./audio-content.mjs";
import { stageAiArt } from "./ai-art.mjs";
import { stageLinuxHost } from "./linux-host.mjs";
import { stageRecastAot } from "./recast-aot.mjs";
import { stageDetourSource } from "./detour-source.mjs";
import { AUDIO_LAB_ASSET_IDS } from "../../apps/sandbox/src/scenes/audio-lab/audio-assets.ts";

const require = createRequire(import.meta.url);
const { build, context } = createRequire(require.resolve("vite/package.json"))("esbuild");

const [appArg = "survey", target = "web", operation = "package", ...flags] = process.argv.slice(2);
if (
  !["web", "ios", "ios-simulator", "macos", "linux"].includes(target) ||
  !["package", "build", "dev", "test", "stage", "replay", "sandbox-physics"].includes(operation)
) {
  throw Error(
    "usage: node scripts/nsh/build.mjs <sandbox|survey|relay|app-dir> web|macos|linux|ios-simulator|ios [package|build|dev|test|stage|replay|sandbox-physics] [NSH flags]"
  );
}

function resolveAppSpec(spec) {
  if (["survey", "relay"].includes(spec)) {
    return {
      mode: "fixture",
      app: spec,
      source: resolve(`fixtures/nsh-conformance/${spec}`),
      manifestPath: resolve(`fixtures/nsh-conformance/${spec}/app.json`)
    };
  }
  const workspaceAppDir = resolve(`apps/${spec}`);
  if (existsSync(resolve(workspaceAppDir, "nsh.app.json"))) {
    return {
      mode: "workspace",
      app: spec,
      source: workspaceAppDir,
      manifestPath: resolve(workspaceAppDir, "nsh.app.json")
    };
  }
  const explicitDir = resolve(spec);
  if (existsSync(resolve(explicitDir, "nsh.app.json"))) {
    return {
      mode: "workspace",
      app: basename(explicitDir),
      source: explicitDir,
      manifestPath: resolve(explicitDir, "nsh.app.json")
    };
  }
  throw Error(
    `Unknown NSH app '${spec}': expected survey, relay, apps/<name>/nsh.app.json, or directory with nsh.app.json`
  );
}

const resolvedApp = resolveAppSpec(appArg);
const { mode, app, source, manifestPath } = resolvedApp;
const cache = resolve(".nsh-cache");
const sandboxPhysics = operation === "sandbox-physics";
const replay = operation === "replay" || sandboxPhysics;
const stage = resolve(
  cache,
  sandboxPhysics ? "sandbox-apps" : replay ? "replay-apps" : "apps",
  target,
  app
);
const plugin = resolve("native/gamekits-nsh");
const web = target === "web";
const dev = operation === "dev";
const webBuild = operation === "build";
if (webBuild && (!web || mode !== "workspace")) throw Error("build requires a Web workspace app");
let domainWatch;

mkdirSync(stage, { recursive: true });
const linuxHostPatch = target === "linux" ? stageLinuxHost(cache, stage) : undefined;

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
    if (process.env.GAMEKITS_NSH_REFRESH_LOCK !== "1") {
      copyFileSync("scripts/nsh/locks/Cargo.lock", `${ws}/Cargo.lock`);
    }
  }
}

const rel = (file) => "./" + relative(stage, resolve(file));
const write = (path, data) =>
  writeFileSync(resolve(stage, path), JSON.stringify(data, null, 2) + "\n");
const sha256File = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const desktopServices = !replay && (web || target === "macos");
const nativeDataDirectory =
  !web && !replay && (desktopServices || (target === "linux" && mode === "workspace"));

let alias = {};
let domainMeta = {};
let uiMeta = {};
let testFileName = "controls.test.tsx";
let nativeFeatures = [];

const recastAot = !web && manifest.recastAot ? stageRecastAot(stage) : undefined;
if (target === "linux" && manifest.recastDetour && !recastAot) {
  throw Error("recastDetour requires the matching Recast AOT kernel for baking and point paths");
}
const detour =
  target === "linux" && recastAot && manifest.recastDetour
    ? stageDetourSource(cache, recastAot.metadata.wasmSha256)
    : undefined;

if (mode === "workspace") {
  const entryPath = resolve(source, manifest.entry ?? "./src/nsh/App.tsx");
  const domainEntryPath = manifest.domainEntry ? resolve(source, manifest.domainEntry) : undefined;
  const testEntryPath = manifest.testEntry ? resolve(source, manifest.testEntry) : undefined;
  const audioContent = app === "sandbox" ? "./audio-content.ts" : undefined;
  if (audioContent) stageAudio(stage, Object.keys(AUDIO_LAB_ASSET_IDS));
  const aiArt = app === "sandbox" ? "./ai-art.ts" : undefined;
  if (aiArt) stageAiArt(source, stage);
  if (testEntryPath) testFileName = basename(testEntryPath);
  if (domainEntryPath) {
    const domainOptions = {
      entryPoints: [domainEntryPath],
      outfile: `${stage}/domain.js`,
      format: "esm",
      platform: "browser",
      target: "es2022",
      bundle: true,
      tsconfig: "tsconfig.base.json",
      alias: {
        "@gamekits/nsh-profile/wgpu": resolve(
          `scripts/nsh/profiles/wgpu.${web ? "web" : "native"}.ts`
        ),
        "@gamekits/nsh-profile/physics": resolve(
          `scripts/nsh/profiles/physics.${web ? "web" : "native"}.ts`
        ),
        "@gamekits/nsh-profile/services": resolve(
          `scripts/nsh/profiles/services.${web ? "web" : "native"}.ts`
        ),
        "@gamekits/nsh-profile/save": resolve(
          `scripts/nsh/profiles/save.${web ? "web" : "native"}.ts`
        ),
        "@gamekits/nsh-profile/text-export": resolve(
          `scripts/nsh/profiles/text-export.${web ? "web" : "native"}.ts`
        ),
        "@gamekits/nsh-profile/launch": resolve("scripts/nsh/profiles/launch.ts"),
        ...recastAot?.alias
      },
      external: [
        "nsh",
        "nsh/*",
        "gamekits-nsh",
        "crypto",
        "fs/promises",
        "path",
        "sandbox-audio-content"
      ],
      define: { "process.env.NODE_ENV": '"production"' },
      inject: !web ? [resolve("scripts/nsh/profiles/clone-data.ts")] : [],
      plugins: [isolatedKoota(), ...(detour ? [detour.projectionPlugin] : [])],
      metafile: true,
      logLevel: "silent"
    };
    if (dev) domainWatch = await context(domainOptions);
    domainMeta = (await (domainWatch?.rebuild() ?? build(domainOptions))).metafile;
  }

  alias = {
    ...(domainEntryPath ? { [`${app}-domain`]: "./domain.js" } : {}),
    ...(audioContent ? { "sandbox-audio-content": audioContent } : {}),
    ...(aiArt ? { "sandbox-ai-art": aiArt } : {}),
    "@gamekits/nsh-ui": rel("packages/nsh-ui/src/index.ts"),
    "@gamekits/nsh-ui/input": rel("packages/nsh-ui/src/input/nsh-input-source.ts"),
    "@gamekits/devtools-ui/nsh": rel("packages/devtools-ui/src/nsh/index.ts"),
    "@gamekits/nsh-profile/wgpu": rel(`scripts/nsh/profiles/wgpu.${web ? "web" : "native"}.ts`),
    "@gamekits/nsh-profile/physics": rel(
      `scripts/nsh/profiles/physics.${web ? "web" : "native"}.ts`
    ),
    "@gamekits/nsh-profile/services": rel(
      `scripts/nsh/profiles/services.${web ? "web" : "native"}.ts`
    ),
    "@gamekits/nsh-profile/save": rel(`scripts/nsh/profiles/save.${web ? "web" : "native"}.ts`),
    "@gamekits/platform-nsh": rel("packages/platform-nsh/src/index.ts"),
    "@gamekits/platform-core": rel("packages/platform-core/src/index.ts"),
    "@gamekits/driver-wgpu": rel("packages/driver-wgpu/src/index.ts"),
    "@gamekits/driver-core": rel("packages/driver-core/src/index.ts"),
    "@gamekits/renderer-core": rel("packages/renderer-core/src/index.ts"),
    "@gamekits/camera-core": rel("packages/camera-core/src/index.ts"),
    "@gamekits/input-core": rel("packages/input-core/src/index.ts"),
    "@gamekits/ui-core": rel("packages/ui-core/src/index.ts"),
    "@gamekits/devtools": rel("packages/devtools/src/index.ts"),
    "@gamekits/app-host": rel("packages/app-host/src/index.ts"),
    "@gamekits/game-runtime": rel("packages/game-runtime/src/index.ts"),
    "@gamekits/event-bus": rel("packages/event-bus/src/index.ts"),
    "@gamekits/asset": rel("packages/asset/src/index.ts"),
    "@gamekits/save": rel("packages/save/src/index.ts"),
    "@gamekits/core": rel("packages/core/src/index.ts")
  };

  const graph = await build({
    entryPoints: [entryPath],
    bundle: true,
    write: false,
    metafile: true,
    jsx: "preserve",
    format: "esm",
    platform: "browser",
    external: ["nsh", "nsh/*", "gamekits-nsh", "crypto", "fs/promises", "path"],
    loader: { ".wav": "file", ".png": "file", ".glb": "file" },
    outdir: stage,
    alias: Object.fromEntries(Object.entries(alias).map(([k, v]) => [k, resolve(stage, v)]))
  });
  uiMeta = graph.metafile;

  const forbidden =
    /(?:^|\/)(react(-dom)?|egui|wgpu-native-demo|react-ui|driver-phaser|driver-three)(?:\/|$)/;
  for (const inputPath of [
    ...Object.keys(domainMeta.inputs ?? {}),
    ...Object.keys(uiMeta.inputs ?? {})
  ]) {
    if (forbidden.test(inputPath)) {
      throw Error(`Forbidden UI/legacy dependency in NSH app '${app}': ${inputPath}`);
    }
  }

  nativeFeatures = manifest.nativeFeatures ?? ["viewport-wgpu", "physics-rapier", "slot-files"];
  if (detour) nativeFeatures = [...nativeFeatures, "navigation-detour"];
  if (target !== "macos" && target !== "linux") {
    nativeFeatures = nativeFeatures.filter((f) => f !== "pcm-output");
  }

  writeFileSync(`${stage}/App.tsx`, `import ${JSON.stringify(rel(entryPath))};\n`);
  for (const entry of manifest.probeEntries ?? [manifest.probeEntry].filter(Boolean)) {
    const path = resolve(source, entry);
    writeFileSync(`${stage}/${basename(path)}`, `import ${JSON.stringify(rel(path))};\n`);
  }
  if (testEntryPath && existsSync(testEntryPath)) {
    copyFileSync(testEntryPath, `${stage}/${testFileName}`);
  }
} else {
  if (desktopServices) stageAudio(stage);
  else writeFileSync(`${stage}/audio-content.ts`, "export const content = [];\n");
  writeFileSync(`${stage}/no-services.ts`, "export const servicesProfile = undefined;\n");

  const domain = await build({
    entryPoints: [
      sandboxPhysics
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
      !web && (sandboxPhysics || desktopServices)
        ? [resolve("scripts/nsh/profiles/clone-data.ts")]
        : [],
    plugins: [isolatedKoota()],
    metafile: true,
    logLevel: "silent"
  });
  domainMeta = domain.metafile;

  alias = {
    "survey-content": "./audio-content.ts",
    "survey-domain": "./domain.js",
    "survey-replay": "./domain.js",
    "@gamekits/nsh-ui": rel("packages/nsh-ui/src/index.ts"),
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
  uiMeta = graph.metafile;

  for (const inputPath of [
    ...Object.keys(domainMeta.inputs ?? {}),
    ...Object.keys(uiMeta.inputs ?? {})
  ]) {
    if (/(?:^|\/)(react(-dom)?|egui|wgpu-native-demo)(?:\/|$)/.test(inputPath)) {
      throw Error(`Forbidden UI dependency: ${inputPath}`);
    }
  }

  nativeFeatures = replay
    ? ["physics-rapier"]
    : ["viewport-wgpu", "physics-rapier", ...(desktopServices ? ["pcm-output", "slot-files"] : [])];

  writeFileSync(
    `${stage}/App.tsx`,
    `import ${JSON.stringify(replay ? "./Replay.tsx" : rel(`${source}/App.tsx`))};\n`
  );
  if (existsSync("fixtures/nsh-conformance/scene/controls.test.tsx")) {
    copyFileSync("fixtures/nsh-conformance/scene/controls.test.tsx", `${stage}/controls.test.tsx`);
  }
  if (replay) {
    const dir = "fixtures/nsh-conformance/probes";
    for (const f of ["Replay.tsx", "replay.test.tsx"]) copyFileSync(`${dir}/${f}`, `${stage}/${f}`);
    copyFileSync(process.env.RAPIER_INCOMING || `${dir}/incoming.json`, `${stage}/incoming.json`);
    testFileName = "replay.test.tsx";
  }
}

write("graph.json", { domain: domainMeta, ui: uiMeta });

const nativeConfig = web
  ? {}
  : {
      features: replay ? [] : [...new Set([...(manifest.features ?? []), "shader"])],
      dependencies: {
        ...manifest.dependencies,
        "gamekits-nsh": {
          path: rel(plugin),
          features: nativeFeatures
        }
      }
    };

const {
  entry: _e,
  domainEntry: _de,
  testEntry: _te,
  probeEntry: _pe,
  probeEntries: _pes,
  nativeFeatures: _nf,
  recastAot: _ra,
  recastDetour: _rd,
  ...nshManifestBase
} = manifest;
const fsCapability =
  !web && manifest.capabilities?.fs
    ? { fs: manifest.capabilities.fs }
    : mode === "fixture" && desktopServices && !web
      ? {
          fs: {
            read: ["${dataDir}/field-instrument"],
            write: ["${dataDir}/field-instrument"]
          }
        }
      : {};

write("nsh.json", {
  ...nshManifestBase,
  ...(nativeDataDirectory && process.env.NSH_F4_DATA_DIR
    ? { dataDir: resolve(process.env.NSH_F4_DATA_DIR) }
    : {}),
  ...(replay ? { id: "org.gamekits.rapierreplay", name: "RapierReplay" } : {}),
  nsh: "=0.9.0",
  resolve: { alias },
  ...nativeConfig,
  capabilities: {
    ...manifest.capabilities,
    ...(desktopServices || manifest.capabilities?.audio ? { audio: true } : {}),
    ...fsCapability,
    windows: manifest.capabilities?.windows ?? true,
    ...(web
      ? {
          host: [
            ...new Set([
              ...(manifest.capabilities?.host ?? []),
              "viewport.open",
              "viewport.frame",
              "viewport.close",
              "wgpu.open",
              "wgpu.close",
              "wgpu.frame",
              "wgpu.draw2d",
              "wgpu.poses",
              "wgpu.lighting",
              "wgpu.preset",
              "wgpu.texture.decode",
              "wgpu.texture.load",
              "wgpu.texture.unload",
              "wgpu.status",
              "wgpu.stats"
            ])
          ]
        }
      : {})
  },
  ...(web ? { web: { ...manifest.web, host: "./web-host.js" } } : {})
});
if (web) {
  await build({
    entryPoints: ["scripts/nsh/profiles/web-host.js"],
    outfile: `${stage}/web-host.js`,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
}

write("build-manifest.json", {
  app,
  mode,
  target,
  operation,
  nshVersion: pins.version,
  nshRelease: pins.release,
  ...(linuxHostPatch ? { linuxHostPatch } : {}),
  ...(recastAot ? { recastAot: recastAot.metadata } : {}),
  ...(detour ? { navigationDetour: detour.metadata } : {}),
  baselineCommit: pins.gamekits,
  cargoLockSha256: existsSync("scripts/nsh/locks/Cargo.lock")
    ? sha256File("scripts/nsh/locks/Cargo.lock")
    : null,
  domainSha256: existsSync(`${stage}/domain.js`) ? sha256File(`${stage}/domain.js`) : null,
  nativeFeatures: web ? [] : nativeFeatures
});

const bin = process.env.NSH_BIN || resolve(cache, "release/nsh/bin/nsh");
if (!process.env.NSH_BIN && !existsSync(bin) && (dev || webBuild)) {
  exec(process.execPath, [resolve("scripts/nsh/bootstrap.mjs")], { stdio: "inherit" });
}
const env = {
  ...process.env,
  NSH_HOME: resolve(cache, "home"),
  NSH_CACHE: resolve(cache, "cli-cache"),
  CARGO_TARGET_DIR: resolve(cache, "target"),
  CARGO_HOME: resolve(cache, "cargo")
};
if (detour) env.GAMEKITS_DETOUR_SOURCE = detour.source;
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
if (!exec(bin, ["--version"], { encoding: "utf8" }).includes(`(${pins.release.slice(0, 7)})`)) {
  throw Error("NSH SHA does not match lock");
}

console.log({ stage, app, mode, target, operation });
if (dev) {
  await domainWatch?.watch();
  const server = spawn(bin, ["dev", ".", "--target", target, ...flags], {
    cwd: stage,
    env,
    stdio: "inherit"
  });
  const stop = () => server.kill("SIGTERM");
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    process.exitCode = await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.once("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
    await domainWatch?.dispose();
  }
} else if (webBuild) {
  const output = resolve(stage, "package");
  exec(bin, ["package", ".", "--target", "web", "--out", output, ...flags], {
    cwd: stage,
    env,
    stdio: "inherit"
  });
  const dist = resolve(source, "dist");
  rmSync(dist, { force: true, recursive: true });
  cpSync(resolve(output, manifest.name), dist, { recursive: true });
} else if (operation !== "stage") {
  exec(
    bin,
    operation === "package"
      ? ["package", ".", "--target", target, "--out", resolve(cache, `out/${target}`), ...flags]
      : ["test", testFileName, "--target", target === "ios-simulator" ? "ios" : target, ...flags],
    { cwd: stage, env, stdio: "inherit" }
  );
  if (!web && process.env.GAMEKITS_NSH_REFRESH_LOCK === "1") {
    const generatedLock = resolve(stage, ".nsh/rust/Cargo.lock");
    if (existsSync(generatedLock)) {
      copyFileSync(generatedLock, "scripts/nsh/locks/Cargo.lock");
      console.log("Refreshed scripts/nsh/locks/Cargo.lock");
    }
  }
}
