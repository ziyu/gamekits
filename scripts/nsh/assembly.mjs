import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import ui from "../../packages/ui-kit/bindings.json" with { type: "json" };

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
  bind("elements", "elements.tsx");
  emit(
    "@gamekits/ui-kit",
    "elements",
    [
      "export { " + ui.containers.join(", ") + ' } from "@gamekits/nsh-profile/elements";',
      "export type { " + ui.containerTypes.join(", ") + ' } from "@gamekits/nsh-profile/elements";',
      "export { " + ui.elements.join(", ") + ' } from "nsh";',
      "export type { " + ui.types.join(", ") + ' } from "nsh";',
      "export { " + ui.inputs.join(", ") + ' } from "nsh/base";',
      "export type { " + ui.inputTypes.join(", ") + ' } from "nsh/base";'
    ].join("\n")
  );
  emit(
    "@gamekits/ui-kit/jsx-runtime",
    "jsx-runtime",
    'export type { JSX } from "nsh/jsx-runtime";'
  );
  if (runtime.sessions) {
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
    modules["@gamekits/ui-kit/theme"] = resolve("packages/ui-kit/src/theme.ts");
    const controls = runtime.sessions ? [...ui.controls, ...ui.sessions] : ui.controls;
    const types = runtime.sessions ? [...ui.controlTypes, ...ui.sessionTypes] : ui.controlTypes;
    const backend = runtime.sessions ? "@gamekits/nsh-ui" : "@gamekits/nsh-ui/controls";
    emit(
      "@gamekits/ui-kit/controls",
      "controls",
      [
        `export { ${controls.join(", ")} } from "${backend}";`,
        `export type { ${types.join(", ")} } from "${backend}";`
      ].join("\n")
    );
  }
  if (runtime.devtools) {
    bind("devtools", "devtools/DevToolsOverlay.tsx");
    emit(
      "@gamekits/ui-kit/devtools",
      "devtools",
      'import {DevToolsOverlayNsh} from "@gamekits/nsh-profile/devtools";\nimport type {DevToolsOverlayProps} from "@gamekits/ui-kit/contract";\nexport const DevToolsOverlay: (props:DevToolsOverlayProps)=>import("nsh").JSX.Element = DevToolsOverlayNsh;'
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
