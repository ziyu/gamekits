import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import kit from "../../packages/ui-kit/package.json" with { type: "json" };

// The TS checker, domain bundler and UI compiler all resolve these same files.
export function assembleProfile(stage, plan, web) {
  const { runtime, manifest } = plan;
  const modules = {};
  const emit = (key, name, source) => {
    const path = resolve(stage, name + ".ts");
    writeFileSync(path, source + "\n");
    modules[key] = path;
  };
  const bind = (name, path = name) => {
    modules["@gamekits/nsh-profile/" + name] = resolve("scripts/nsh/profiles/" + path);
  };
  const select = (name) => bind(name, name + (web ? ".web.ts" : ".native.ts"));
  emit("@gamekits/nsh-profile/target", "target", plan.targetSource);
  for (const [entry, source] of Object.entries(kit.exports)) {
    if (entry === "./sessions" && !runtime.sessions) continue;
    if (entry === "./devtools" && !runtime.devtools) continue;
    if (entry === "./controls" && !plan.window) continue;
    modules[kit.name + entry.slice(1)] = resolve("packages/ui-kit", source);
  }
  modules["#ui-primitives"] = resolve("scripts/nsh/profiles/elements.tsx");
  if (runtime.sessions) {
    if (runtime.viewport) modules["#ui-sessions"] = resolve("packages/nsh-ui/src/sessions.ts");
    else {
      emit(
        "#ui-sessions",
        "sessions-without-runtime-viewport",
        [
          "export { AppSessions, SessionView, useAppSession } from " +
            JSON.stringify(resolve("packages/nsh-ui/src/AppSessions")) +
            ";",
          "export type { AppSessionsProps, SessionViewProps } from " +
            JSON.stringify(resolve("packages/ui-kit/src/session-host")) +
            ";"
        ].join("\n")
      );
      modules[kit.name + "/sessions"] = modules["#ui-sessions"];
    }
    bind("window", "window.tsx");
    const factory = web ? "nativeComponent" : "gpuView";
    const view = runtime.viewport === "wgpu" ? "gamekits.wgpu" : "gamekits.viewport";
    emit(
      "@gamekits/nsh-profile/surface",
      "surface",
      runtime.viewport
        ? "import { " +
            factory +
            ' } from "nsh";\nexport const surfaceBinding = { Surface: ' +
            factory +
            '<{slot:number}>("' +
            view +
            '", {props:["slot"]}) };'
        : "export const surfaceBinding = {};"
    );
  }
  if (plan.window) {
    modules["#ui-controls"] = resolve("packages/nsh-ui/src/controls.ts");
  }
  if (runtime.devtools) {
    bind("devtools", "devtools/DevToolsOverlay.tsx");
    emit(
      "#ui-devtools",
      "devtools",
      'export { DevToolsOverlayNsh as DevToolsOverlay } from "@gamekits/nsh-profile/devtools";'
    );
  }
  const imports = ['import type {AppProfile} from "@gamekits/app-host";'];
  const adapters = [];
  function adapter(from, symbol, name = symbol) {
    imports.push("import { " + symbol + " as " + name + ' } from "' + from + '";');
    adapters.push(name);
  }
  if (runtime.viewport) select(runtime.viewport);
  if (runtime.viewport === "wgpu") {
    bind("graphics", "graphics.ts");
    adapter("@gamekits/nsh-profile/graphics", "graphics");
    adapter("@gamekits/nsh-ui/input", "createNshInputSource", "createInputSource");
  }
  if (runtime.viewport === "shader") {
    bind("frames", "shader.ts");
    adapter("@gamekits/nsh-profile/frames", "openShader");
  }
  for (const dim of new Set(runtime.physics)) {
    select("physics" + dim);
    adapter("@gamekits/nsh-profile/physics" + dim, "loadPhysics" + dim);
  }
  if (runtime.physics?.includes("2d") && runtime.physics.includes("3d")) {
    bind("physics", "physics.ts");
    adapter("@gamekits/nsh-profile/physics", "loadPhysics");
  }
  if (runtime.navigation)
    adapter("@gamekits/navigation-recast", "initializeRecastNavigation", "initializeNavigation");
  if (runtime.storage) {
    select("save");
    adapter("@gamekits/nsh-profile/save", "createNshSaveStore", "createSaveStore");
  }
  if (runtime.textExport) {
    select("text-export");
    adapter("@gamekits/nsh-profile/text-export", "exportTextFile");
  }
  if (manifest.capabilities.audio) {
    select("services");
    adapter("@gamekits/nsh-profile/services", "servicesProfile", "createAudio");
  }
  emit(
    "@app/profile",
    "profile",
    [
      ...imports,
      "export const profile = {id:" +
        JSON.stringify(manifest.id) +
        ",adapters:{" +
        adapters.join(", ") +
        "}} satisfies AppProfile;"
    ].join("\n")
  );
  return modules;
}
