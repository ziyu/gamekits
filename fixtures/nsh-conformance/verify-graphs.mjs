// Inspect the actual staged app and the assembled runner. Invoke after both targets are packaged.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const cache = resolve(".nsh-cache");
for (const target of ["web", "linux"]) {
  for (const app of ["window-only", "physics-2d", "survey", "relay", "sandbox"]) {
    const stage = resolve(cache, "apps", target, app);
    const json = (name) => JSON.parse(readFileSync(resolve(stage, name), "utf8"));
    const manifest = json("nsh.json");
    const { domain, ui, host } = json("graph.json");
    const inputs = [
      ...Object.keys(domain?.inputs ?? {}),
      ...Object.keys(ui.inputs),
      ...Object.keys(host?.inputs ?? {})
    ].join("\n");
    assert.doesNotMatch(
      inputs,
      /\.test\.|\/probes?\/|\/tests?\/|Probe\.[jt]sx?\b|test-domain|w[1-4]-/i
    );
    if (app !== "sandbox") assert.doesNotMatch(inputs, /apps\/sandbox|sandbox-audio|sandbox-ai/);
    else assert.doesNotMatch(inputs, /fixtures\/nsh-conformance/);
    assert.doesNotMatch(inputs, /packages\/app-kit\//);
    if (app !== "window-only" && app !== "physics-2d") {
      const sandbox = app === "sandbox";
      const features = sandbox
        ? [
            "viewport-wgpu",
            "physics-rapier2d",
            "physics-rapier3d",
            "slot-files",
            "pcm-output",
            "navigation-detour"
          ]
        : ["viewport-shader", "physics-rapier2d", "physics-rapier3d", "slot-files", "pcm-output"];
      const capabilities = {
        application: true,
        windows: true,
        audio: true,
        ...(sandbox ? { clipboard: true } : {})
      };
      if (target === "linux") {
        const directory = "${dataDir}/" + (sandbox ? "sandbox" : "field-instrument");
        assert.deepEqual(manifest.capabilities, {
          ...capabilities,
          fs: { read: [directory], write: [directory] }
        });
        assert.deepEqual(manifest.dependencies["gamekits-nsh"].features, features);
        assert.deepEqual(Object.keys(manifest.dependencies), ["gamekits-nsh"]);
      } else {
        const channels = sandbox
          ? [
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
            ].map((k) => "wgpu." + k)
          : ["viewport.open", "viewport.frame", "viewport.close"];
        assert.deepEqual(manifest.capabilities, { ...capabilities, host: channels });
        assert.equal(manifest.dependencies, undefined);
      }
      if (!sandbox)
        assert.doesNotMatch(inputs, /driver-wgpu|recast|devtools-ui|text-export|wgpu-bridge/);
      continue;
    }
    assert.deepEqual(manifest.capabilities, { windows: true });
    assert.equal(host, undefined);
    assert.doesNotMatch(
      inputs,
      /wgpu|audio-(core|content)|save-indexeddb|recast|rapier3d|platform-nsh|slot-store/
    );
    const flat = app === "physics-2d";
    if (!flat) assert.doesNotMatch(inputs, /rapier|physics-/);
    if (target === "web") {
      if (flat) assert.match(inputs, /rapier2d-compat/);
      assert.equal(manifest.web, undefined);
      continue;
    }
    if (!flat) {
      assert.equal(manifest.dependencies, undefined);
      assert.equal(manifest.features, undefined);
    } else assert.deepEqual(manifest.dependencies["gamekits-nsh"].features, ["physics-rapier2d"]);
    const deps = execFileSync(
      "cargo",
      [
        "tree",
        "--locked",
        "--offline",
        "--edges",
        "normal",
        "-p",
        flat ? "nsh-app-gamekits-nsh-linux-app" : "nsh-app--linux-app",
        "--no-default-features",
        "--features",
        "js"
      ],
      {
        cwd: resolve(stage, flat ? ".nsh/rust-describe" : ".nsh/rust"),
        env: { ...process.env, CARGO_HOME: resolve(cache, "cargo") },
        encoding: "utf8"
      }
    );
    if (flat) assert.match(deps, /rapier2d v/);
    else assert.doesNotMatch(deps, /gamekits-nsh v|gamekits-rapier v|rapier2d v/);
    assert.doesNotMatch(deps, /rapier3d v|viewport-wgpu v|gamekits-audio v/);
    if (flat)
      assert.doesNotMatch(
        readFileSync(resolve(stage, ".nsh/types/gamekits-nsh.d.ts"), "utf8"),
        /SlotFiles|PcmOutput|FramesModule|ViewportHost/
      );
  }
}
console.log("Production graphs, permissions and native solver dependencies verified");
