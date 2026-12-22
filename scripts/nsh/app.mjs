import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { execFileSync as exec } from "node:child_process";
import pins from "./pins.json" with { type: "json" };

export function parseCommand(args) {
  const flags = [...args];
  function take(key) {
    const index = flags.indexOf(key);
    if (index < 0) throw Error(`Missing ${key}`);
    return flags.splice(index, 2)[1];
  }
  const named = flags.includes("--app") || flags.includes("--target");
  const operation = named ? flags.shift() : (flags.splice(2, 1)[0] ?? "package");
  const app = named ? take("--app") : flags.shift();
  const target = named ? take("--target") : flags.shift();
  if (
    !app ||
    !["web", "linux", "macos", "ios", "ios-simulator"].includes(target) ||
    !["dev", "build", "package", "test", "stage"].includes(operation)
  ) {
    throw Error(
      "usage: corepack pnpm nsh dev|build|package|test|stage --app <name|directory> --target web|linux|macos|ios|ios-simulator [NSH flags]"
    );
  }
  const source = [
    resolve(app),
    resolve("apps", app),
    resolve("fixtures/nsh-conformance", app)
  ].find((dir) => existsSync(resolve(dir, "nsh.app.json")));
  if (!source) throw Error(`Unknown NSH app '${app}': missing nsh.app.json`);
  return { app: basename(source), source, target, operation, flags };
}

const posts = {
  shader: ["viewport.open", "viewport.frame", "viewport.close"],
  wgpu: [
    "open",
    "close",
    "frame",
    "draw2d",
    "poses",
    "lighting",
    "preset",
    "texture.decode",
    "texture.load",
    "texture.unload",
    "status",
    "stats"
  ].map((key) => "wgpu." + key)
};

export function resolveTarget({ source, operation, target }) {
  const manifest = JSON.parse(readFileSync(resolve(source, "nsh.app.json"), "utf8"));
  const {
    id,
    name,
    version,
    entry,
    domain,
    testDomainEntry,
    window,
    runtime = {},
    capabilities = {},
    assets,
    declarations = [],
    probeEntries = [],
    testEntry,
    ...rest
  } = manifest;
  const { viewport, physics = [], storage, navigation, textExport } = runtime;
  const web = target === "web";
  const testing = operation === "test";
  const check = (ok, message) => {
    if (!ok) throw Error(`${name} (${target}): ${message}`);
  };
  const file = (path) => {
    check(path && existsSync(resolve(source, path)), `missing app file '${path}'`);
    return resolve(source, path);
  };
  check(id && name && version && entry, "id, name, version and entry are required");
  for (const key of Object.keys(runtime)) {
    check(
      [
        "viewport",
        "physics",
        "storage",
        "navigation",
        "textExport",
        "sessions",
        "devtools"
      ].includes(key),
      `unknown required runtime capability '${key}'`
    );
  }
  for (const key of Object.keys(capabilities)) {
    check(
      ["application", "windows", "audio", "clipboard"].includes(key),
      "unsupported capability '" + key + "'"
    );
    check(
      capabilities[key] === undefined || typeof capabilities[key] === "boolean",
      `capabilities.${key} must be a boolean`
    );
  }
  check(
    !window || (capabilities.windows === true && window.width > 0 && window.height > 0),
    "a window requires capabilities.windows and positive width and height"
  );
  for (const key of ["sessions", "devtools", "textExport"])
    check(
      runtime[key] === undefined || typeof runtime[key] === "boolean",
      "runtime." + key + " must be a boolean"
    );
  check(!runtime.sessions || window, "runtime.sessions requires a window");
  check(
    !runtime.devtools || (runtime.sessions && capabilities.clipboard),
    "runtime.devtools requires runtime.sessions and capabilities.clipboard"
  );
  check(!viewport || Object.hasOwn(posts, viewport), "unsupported runtime.viewport");
  check(
    Array.isArray(physics) && physics.every((d) => ["2d", "3d"].includes(d)),
    "unsupported runtime.physics dimension"
  );
  check(!navigation || navigation === "recast", "unsupported runtime.navigation");
  check(
    !capabilities.audio || ["web", "linux", "macos", "ios", "ios-simulator"].includes(target),
    "required audio output unavailable"
  );
  check(
    storage === undefined ||
      (typeof storage === "string" && /^[a-z0-9][a-z0-9._-]*$/i.test(storage)),
    "invalid runtime.storage namespace"
  );
  check(!textExport || storage, "runtime.textExport requires runtime.storage");
  const domainEntry = testing && testDomainEntry ? testDomainEntry : domain;
  check(
    !rest.nativeFeatures && !rest.dependencies && !rest.features && !rest.web?.host,
    "declare optional host features through runtime"
  );
  const dataDirectory = storage ? "${dataDir}/" + storage : undefined;
  const features = [];
  if (viewport) features.push(viewport === "shader" ? "viewport-shader" : "viewport-wgpu");
  for (const dimension of new Set(physics)) features.push("physics-rapier" + dimension);
  if (storage) features.push("slot-files");
  if (capabilities.audio) features.push("pcm-output");
  if (navigation && target === "linux") features.push("navigation-detour");
  const permissions = { ...capabilities };
  if (!web && dataDirectory) permissions.fs = { read: [dataDirectory], write: [dataDirectory] };
  if (web && viewport)
    permissions.host = [...new Set([...(permissions.host ?? []), ...posts[viewport]])];
  return {
    manifest: { id, name, version, ...rest, capabilities: permissions },
    entry: file(entry),
    domainEntry: domainEntry && file(domainEntry),
    testEntry: testing ? file(testEntry) : undefined,
    probes: testing ? probeEntries.map(file) : [],
    assets: assets && file(assets),
    declarations: declarations.map(file),
    window,
    runtime,
    features: web ? [] : features,
    targetSource: [
      "export const appInfo = " + JSON.stringify({ id, name, version }) + ";",
      "export const dataDirectory = " + JSON.stringify(dataDirectory) + ";",
      "export const permissions = " +
        JSON.stringify({
          window: !!capabilities.windows,
          clipboard: !!capabilities.clipboard,
          storage: !!storage,
          "fs.read": !!permissions.fs,
          "fs.write": !!permissions.fs,
          "fs.atomic_replace": !!permissions.fs
        }) +
        ";",
      !web && storage
        ? 'import * as fsPromises from "fs/promises"; import * as path from "path"; import { SlotFiles } from "gamekits-nsh"; export const files = {fsPromises,path,replaceFile: (a:string,b:string)=>SlotFiles.replace(a,b)};'
        : "export const files = {};"
    ].join("\n")
  };
}

export function checkSdk(cache, target, env, features) {
  const bin = process.env.NSH_BIN || resolve(cache, "release/nsh/bin/nsh");
  if (
    !process.env.NSH_BIN &&
    (!existsSync(bin) ||
      (target === "web" && !existsSync(resolve(cache, "release/nsh/components/web.json"))))
  ) {
    exec(process.execPath, [resolve("scripts/nsh/bootstrap.mjs")], { stdio: "inherit" });
  }
  const version = exec(bin, ["--version"], { encoding: "utf8", env });
  if (!version.includes(pins.version) || !version.includes("(" + pins.release.slice(0, 7) + ")"))
    throw Error("NSH SDK does not match pins.json: " + version);
  if (target !== "web") {
    if (process.platform !== (target === "linux" ? "linux" : "darwin"))
      throw Error("Unsupported build host for " + target);
    for (const tool of [
      "cargo",
      "rustc",
      "cc",
      ...(features.includes("navigation-detour") ? ["c++"] : [])
    ])
      exec(tool, ["--version"], { env });
    if (target === "linux")
      exec(
        "pkg-config",
        [
          "--print-errors",
          "--exists",
          "gtk4",
          ...(features.includes("pcm-output") ? ["alsa"] : [])
        ],
        { env }
      );
  }
  return bin;
}
