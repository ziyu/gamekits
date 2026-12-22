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
import { stageAudio } from "./audio-content.mjs";
import { assembleProfile } from "./assembly.mjs";
import { isolatedKoota } from "./isolated-koota.mjs";
import { writeTypeConfig } from "./type-config.mjs";
import { pathToFileURL } from "node:url";
import { parseCommand, resolveTarget, checkSdk } from "./app.mjs";
import { stageLinuxHost } from "./linux-host.mjs";
import { stageRecastAot } from "./recast-aot.mjs";
import { stageDetourSource } from "./detour-source.mjs";
const require = createRequire(import.meta.url);
const { build, context } = createRequire(require.resolve("vite/package.json"))("esbuild");
const command = parseCommand(process.argv.slice(2));
const { app, source, target, operation, flags } = command;
const plan = resolveTarget(command);
const { manifest, runtime, features: nativeFeatures, domainEntry, entry, testEntry } = plan;
const cache = resolve(".nsh-cache");
const mode = testEntry ? "tests" : "apps";
const stage = resolve(cache, mode, target, app);
const plugin = resolve("native/gamekits-nsh");
const web = target === "web";
const dev = operation === "dev";
const webBuild = web && operation === "build";
let domainWatch;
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
const bin = checkSdk(cache, target, env, nativeFeatures);
const linuxHostPatch = target === "linux" ? stageLinuxHost(cache, stage) : undefined;
if (!web && nativeFeatures.length) {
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
const recastAot = !web && runtime.navigation ? stageRecastAot(stage) : undefined;
const detour = nativeFeatures.includes("navigation-detour")
  ? stageDetourSource(cache, recastAot.metadata.wasmSha256)
  : undefined;
if (detour) env.GAMEKITS_DETOUR_SOURCE = detour.source;
const assets = plan.assets
  ? await (
      await import(pathToFileURL(plan.assets))
    ).stageAssets(stage, {
      source,
      stageAudio,
      baselineCommit: pins.gamekits
    })
  : {};
const profiles = assembleProfile(stage, plan, web);
const requiredProfiles = {
  name: "declared-nsh-capabilities",
  setup(builder) {
    builder.onResolve({ filter: /^@gamekits\/nsh-profile\// }, ({ path }) => {
      if (!profiles[path]) {
        throw Error(
          `${app} (${target}) requires ${path}. Check runtime and capabilities in nsh.app.json`
        );
      }
    });
    builder.onResolve({ filter: /^@gamekits\/ui-kit\// }, ({ path }) => {
      if (!profiles[path]) throw Error(app + " (" + target + ") has no binding for " + path);
    });
    builder.onResolve({ filter: /^@gamekits\/nsh-profile\/devtools$/ }, () => {
      if (!manifest.capabilities.clipboard) {
        throw Error(`${app} (${target}) needs capabilities.clipboard for NSH DevTools`);
      }
    });
  }
};
const external = ["nsh", "nsh/*", "gamekits-nsh", "crypto", "fs/promises", "path"];
const options = {
  bundle: true,
  platform: "browser",
  target: "es2022",
  format: "esm",
  tsconfig: "tsconfig.base.json",
  metafile: true,
  logLevel: "silent"
};
let domainMeta;
if (domainEntry) {
  const domainOptions = {
    ...options,
    entryPoints: { domain: domainEntry },
    outdir: stage,
    splitting: web,
    chunkNames: "chunks/[name]-[hash]",
    alias: { ...profiles, ...recastAot?.alias },
    external: [...external, ...Object.keys(assets)],
    loader: { ".wgsl": "text" },
    define: { "process.env.NODE_ENV": '"production"' },
    inject: web ? [] : [resolve("scripts/nsh/profiles/clone-data.ts")],
    plugins: [requiredProfiles, isolatedKoota(), ...(detour ? [detour.projectionPlugin] : [])]
  };
  if (dev) domainWatch = await context(domainOptions);
  domainMeta = (await (domainWatch?.rebuild() ?? build(domainOptions))).metafile;
}
const alias = {
  ...assets,
  ...Object.fromEntries(Object.entries(profiles).map(([key, path]) => [key, rel(path)])),
  ...(domainEntry ? { "@app/domain": "./domain.js" } : {}),
  "@gamekits/nsh-ui": rel("packages/nsh-ui/src/index.ts"),
  "@gamekits/nsh-ui/input": rel("packages/nsh-ui/src/input/nsh-input-source.ts"),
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
const appImport = JSON.stringify(rel(entry));
const windowSpec = plan.window;
writeFileSync(
  resolve(stage, "App.tsx"),
  windowSpec
    ? [
        'import { mount } from "nsh";',
        'import { Window } from "nsh/desktop";',
        "import { FocusWindow } from " +
          JSON.stringify(rel("packages/nsh-ui/src/focus-targets.tsx")) +
          ";",
        "import App from " + appImport + ";",
        ...(runtime.sessions ? ['import { WindowRoot } from "@gamekits/nsh-profile/window";'] : []),
        'mount(() => <Window id="main" title={' +
          JSON.stringify(windowSpec.title) +
          "} defaultSize={" +
          JSON.stringify({ width: windowSpec.width, height: windowSpec.height }) +
          "}><FocusWindow>" +
          (runtime.sessions
            ? "<WindowRoot render={context => <App {...context} />} />"
            : "<App />") +
          "</FocusWindow></Window>);"
      ].join("\n")
    : "import " + appImport + ";\n"
);
for (const path of plan.probes)
  writeFileSync(resolve(stage, basename(path)), "import " + JSON.stringify(rel(path)) + ";\n");
if (testEntry) copyFileSync(testEntry, resolve(stage, basename(testEntry)));
const ui = await build({
  ...options,
  entryPoints: [resolve(stage, "App.tsx"), ...plan.probes, ...(testEntry ? [testEntry] : [])],
  write: false,
  jsx: "preserve",
  plugins: [requiredProfiles],
  external,
  loader: { ".wav": "file", ".png": "file", ".glb": "file" },
  outdir: stage,
  alias: Object.fromEntries(Object.entries(alias).map(([k, v]) => [k, resolve(stage, v)]))
});
const uiMeta = ui.metafile;
const forbidden =
  /(?:^|\/)(react(-dom)?|egui|wgpu-native-demo|react-ui|driver-phaser|driver-three)(?:\/|$)/;
const viewport = runtime.viewport;
const nativeConfig =
  web || !nativeFeatures.length
    ? {}
    : {
        features: viewport ? ["shader"] : [],
        dependencies: { "gamekits-nsh": { path: rel(plugin), features: nativeFeatures } },
        ...(runtime.storage && process.env.NSH_F4_DATA_DIR
          ? { dataDir: resolve(process.env.NSH_F4_DATA_DIR) }
          : {})
      };
write("nsh.json", {
  ...manifest,
  ...(windowSpec
    ? {
        window: {
          title: windowSpec.title,
          defaultSize: { width: windowSpec.width, height: windowSpec.height }
        }
      }
    : {}),
  nsh: "=" + pins.version,
  resolve: { alias },
  ...nativeConfig,
  ...(web && viewport ? { web: { ...manifest.web, host: "./web-host.js" } } : {})
});
let host;
if (web && viewport) {
  host = (
    await build({
      ...options,
      entryPoints: [
        viewport === "shader"
          ? "scripts/nsh/profiles/web-shader-host.js"
          : "scripts/nsh/profiles/web-host.js"
      ],
      outfile: resolve(stage, "web-host.js")
    })
  ).metafile;
}
for (const graph of [domainMeta, uiMeta, host]) {
  for (const path of Object.keys(graph?.inputs ?? {})) {
    if (forbidden.test(path)) {
      throw Error(`Forbidden UI/legacy dependency in NSH app '${app}': ${path}`);
    }
    if (
      windowSpec &&
      !testEntry &&
      /(?:^|\/)(?:tests?|probes?)\/|\.test\.|test-domain|Probe\.[jt]sx?$/i.test(path)
    ) {
      throw Error(`Test input in production app '${app}': ${path}`);
    }
  }
}
write("graph.json", { domain: domainMeta, ui: uiMeta, host });
writeTypeConfig(stage, plan, profiles, assets);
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
  domainSha256: domainEntry ? sha256File(`${stage}/domain.js`) : null,
  nativeFeatures: web ? [] : nativeFeatures
});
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
    operation === "package" || operation === "build"
      ? ["package", ".", "--target", target, "--out", resolve(cache, `out/${target}`), ...flags]
      : [
          "test",
          basename(testEntry),
          "--target",
          target === "ios-simulator" ? "ios" : target,
          ...flags
        ],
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
if (!dev && operation !== "stage")
  exec("corepack", ["pnpm", "exec", "tsc", "--noEmit", "-p", resolve(stage, "types.json")], {
    stdio: "inherit"
  });
