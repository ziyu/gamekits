import { execFileSync as exec } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, join, relative } from "node:path";
import pins from "./pins.json" with { type: "json" };
const cache = resolve(".nsh-cache");
function digest(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}
function files(dir) {
  return readdirSync(dir)
    .sort()
    .flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : [p];
    });
}
console.log({
  pins,
  nsh: exec(`${cache}/release/nsh/bin/nsh`, ["--version"], { encoding: "utf8" }).trim(),
  pnpmLock: digest("pnpm-lock.yaml")
});
for (const target of ["web", "macos", "ios-simulator", "ios"])
  for (const app of ["survey", "relay"]) {
    const dir = join(cache, "apps", target, app),
      graph = JSON.parse(readFileSync(join(dir, "graph.json")));
    const product = join(
      cache,
      "out",
      target,
      (app === "survey" ? "Survey" : "Relay") + (target === "web" ? "" : ".app")
    );
    const productFiles = files(product),
      tree = createHash("sha256");
    for (const f of productFiles) tree.update(`${relative(product, f)}\0${digest(f)}\n`);
    const data = {
      app,
      target,
      files: productFiles.length,
      sha256: tree.digest("hex"),
      entry: digest(`fixtures/nsh-conformance/${app}/App.tsx`),
      domain: digest(join(dir, "domain.js")),
      uiInputs: Object.keys(graph.ui.inputs).length
    };
    if (target !== "web") {
      const ws = join(dir, ".nsh/rust-describe"),
        triple = {
          macos: "aarch64-apple-darwin",
          ios: "aarch64-apple-ios",
          "ios-simulator": "aarch64-apple-ios-sim"
        }[target];
      const pkg = `nsh-app-gamekits-nsh-${target === "macos" ? "macos" : "ios"}-app`,
        rust = join(cache, "rustup/toolchains/1.97.0-aarch64-apple-darwin/bin");
      const deps = exec(
        "cargo",
        [
          "tree",
          "--locked",
          "--offline",
          "--manifest-path",
          join(ws, "Cargo.toml"),
          "-p",
          pkg,
          "--target",
          triple,
          "-e",
          "normal",
          "--prefix",
          "none",
          "--no-default-features",
          "--features",
          "js,shader"
        ],
        {
          env: {
            ...process.env,
            PATH: `${rust}:${process.env.PATH}`,
            CARGO_HOME: join(cache, "cargo")
          },
          encoding: "utf8"
        }
      );
      if (
        /^(egui|eframe|winit) v/m.test(deps) ||
        !/^gamekits-nsh v/m.test(deps) ||
        !/^viewport-wgpu v/m.test(deps)
      )
        throw Error(`Invalid native runner graph: ${app}/${target}`);
      data.runnerLock = digest(join(ws, "Cargo.lock"));
      data.nativeDeps = [
        ...new Set(
          deps
            .split("\n")
            .map((x) => x.split(" ")[0])
            .filter(Boolean)
        )
      ].length;
    }
    console.log(JSON.stringify(data));
  }
