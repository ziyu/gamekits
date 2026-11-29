import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { colyseusConsumerSource, verifyColyseusSdkRuntime } from "./colyseus-consumer-fixtures.mjs";

const require = createRequire(import.meta.url);

/** Install the same compiler and Node environment declarations as the build. */
export function releaseConsumerTypeDependencies() {
  return Object.fromEntries(
    ["typescript", "@types/node"].map((name) => [name, require(`${name}/package.json`).version])
  );
}

/** Exercise native interop using the exact dependency ranges declared by the adapters. */
export function releaseConsumerNativeDependencies(manifests) {
  const dependencies = {};
  for (const dimension of ["2d", "3d"]) {
    const manifest = manifests.find(
      (entry) => entry.name === `@gamekits/physics-rapier${dimension}`
    );
    if (!manifest) continue;
    const dependency = `@dimforge/rapier${dimension}-compat`;
    const range = manifest.dependencies?.[dependency];
    if (typeof range !== "string") {
      throw new Error(`Native consumer requires ${manifest.name} to declare ${dependency}`);
    }
    dependencies[dependency] = range;
  }
  const colyseus = manifests.find((entry) => entry.name === "@gamekits/multiplayer-colyseus");
  if (colyseus) {
    const range = colyseus.dependencies?.["@colyseus/better-call"];
    if (typeof range !== "string") {
      throw new Error(
        "Colyseus native route consumer requires the adapter's better-call dependency"
      );
    }
    dependencies["@colyseus/better-call"] = range;
  }
  return dependencies;
}

function hasTypeExport(value) {
  if (typeof value === "string") {
    return /\.d\.(?:ts|mts|cts)$/.test(value);
  }
  return value !== null && typeof value === "object" && Object.values(value).some(hasTypeExport);
}

function publicTypeSpecifiers(consumerDir, packageNames) {
  return packageNames.flatMap((name) => {
    const manifest = JSON.parse(
      readFileSync(join(consumerDir, "node_modules", name, "package.json"), "utf8")
    );
    const exports = manifest.exports;
    const entries =
      exports &&
      typeof exports === "object" &&
      Object.keys(exports).some((key) => key.startsWith("."))
        ? Object.entries(exports)
        : [[".", exports ?? manifest.types]];
    const specifiers = entries
      .filter(([, target]) => hasTypeExport(target))
      .map(([subpath]) => {
        if (subpath.includes("*")) {
          throw new Error(
            `Release type smoke requires concrete public exports: ${name}/${subpath}`
          );
        }
        return subpath === "." ? name : `${name}${subpath.slice(1)}`;
      });
    if (specifiers.length === 0) {
      throw new Error(`Release package has no public type entry: ${name}`);
    }
    return specifiers;
  });
}

function consumerSource(specifiers, packageNames) {
  const packages = new Set(packageNames);
  const source = [
    'import { strict as assert } from "node:assert";',
    ...specifiers.map(
      (specifier, index) => `import type * as Entry${index} from ${JSON.stringify(specifier)};`
    ),
    "export type PublishedEntryPoints = {",
    ...specifiers.map(
      (specifier, index) => `  ${JSON.stringify(specifier)}: typeof Entry${index};`
    ),
    "};",
    "type Assert<T extends true> = T;",
    "type IsAny<T> = 0 extends (1 & T) ? true : false;"
  ];

  if (packages.has("@gamekits/core")) {
    source.push(`
import { Clock, type ClockSnapshot } from "@gamekits/core";
type ClockIsConcrete = Assert<IsAny<ClockSnapshot> extends false ? true : false>;
const clock = new Clock({ mode: "fixed", stepMs: 10, maxStepsPerTick: 2 });
clock.start();
const snapshot: ClockSnapshot = clock.advance(35);
assert.equal(snapshot.ticks, 2);
assert.equal(snapshot.timing?.mode, "fixed");
assert.equal(snapshot.timing?.mode === "fixed" && snapshot.timing.accumulatorMs, 15);
clock.stop();
assert.equal(clock.step().ticks, 3);
`);
  }
  if (packages.has("@gamekits/data")) {
    source.push(`
import { createDataRegistry, type DataPack, type DataRegistryChangeResult } from "@gamekits/data";
const data = createDataRegistry();
data.registerType<{ amount: number }>({ type: "release.item" });
const pack: DataPack = {
  id: "release", version: "1",
  entries: [{ type: "release.item", id: "wood", data: { amount: 3 } }]
};
const change: DataRegistryChangeResult = data.applyChanges({ register: [pack] });
assert.equal(change.revision, 1);
assert.equal(data.getValue<{ amount: number }>("release.item", "wood").amount, 3);
assert.deepEqual(data.exportPack("release"), pack);
`);
  }
  if (packages.has("@gamekits/camera-core")) {
    source.push(`
import { createCameraController3D, type CameraState3D } from "@gamekits/camera-core";
const controller = createCameraController3D({ viewport: { width: 800, height: 600 } });
controller.pan({ x: 2, y: 0, z: 0 });
const cameraState: CameraState3D = controller.getState();
assert.equal(cameraState.target.x, 2);
assert.equal(controller.screenToRay({ x: 400, y: 300 }).direction.z < 0, true);
`);
  }
  if (packages.has("@gamekits/app-host") && packages.has("@gamekits/camera-core")) {
    source.push(`
import { createStandardCamera3DModule } from "@gamekits/app-host";
const cameraModule = createStandardCamera3DModule({
  controller,
  actions: [{ actionId: "camera.pan", command: { type: "pan", offset: { x: 1, y: 0, z: 0 } } }],
  resolveFollowTarget(entity, context) {
    const id: string | number = entity;
    void id;
    void context.world;
    return { x: 0, y: 0, z: 0 };
  },
  sync(state) {
    const position: number = state.position.x;
    void position;
  }
});
type CameraModuleIsConcrete = Assert<IsAny<typeof cameraModule> extends false ? true : false>;
assert.equal(cameraModule.id, "gamekits.camera3d");
`);
  }
  if (packages.has("@gamekits/driver-three")) {
    source.push(`
import { createThreeDriver, type ThreeNativeObject } from "@gamekits/driver-three";
type NativeObjectIsConcrete = Assert<IsAny<ThreeNativeObject> extends false ? true : false>;
const three = createThreeDriver({ id: "release.types" });
assert.equal(typeof three.adapters().camera3D.screenToRay, "function");
three.dispose();
`);
  }
  if (packages.has("@gamekits/multiplayer-colyseus")) {
    source.push(colyseusConsumerSource);
  }
  source.push(
    `console.log("Published type/runtime consumer passed (${specifiers.length} public entries)");\n`
  );
  return source.join("\n");
}

function browserPhysicsSource(packageNames) {
  const source = [];
  for (const dimension of ["2d", "3d"]) {
    if (!packageNames.includes(`@gamekits/physics-rapier${dimension}`)) continue;
    const gravity = dimension === "2d" ? "{ x: 0, y: -9.81 }" : "{ x: 0, y: -9.81, z: 0 }";
    source.push(`
import * as Native${dimension} from "@dimforge/rapier${dimension}-compat";
import { initRapier${dimension}PhysicsBackend, type Rapier${dimension}PhysicsNative } from "@gamekits/physics-rapier${dimension}";
const scene${dimension} = (await initRapier${dimension}PhysicsBackend()).createScene({ id: "types.${dimension}", gravity: ${gravity} });
const native${dimension} = scene${dimension}.native?.();
if (!native${dimension}) throw new Error("Missing Rapier ${dimension} native handles");
const publicWorld${dimension}: Native${dimension}.World = native${dimension}.world;
const externalWorld${dimension}: Rapier${dimension}PhysicsNative["world"] = new Native${dimension}.World(${gravity});
const publicQueue${dimension}: Native${dimension}.EventQueue = native${dimension}.eventQueue;
const publicBody${dimension}: Native${dimension}.RigidBody | undefined = native${dimension}.bodies.values().next().value;
const publicCollider${dimension}: Native${dimension}.Collider | undefined = native${dimension}.colliders.values().next().value;
if (!(publicWorld${dimension} instanceof Native${dimension}.World)) throw new Error("Rapier native class identity changed");
void publicQueue${dimension}; void publicBody${dimension}; void publicCollider${dimension};
scene${dimension}.step(16);
externalWorld${dimension}.free();
scene${dimension}.dispose();
`);
  }
  if (source.length === 0) return undefined;
  source.push(
    'console.log("Browser physics types and native interop passed without Node declarations");\n'
  );
  return source.join("\n");
}

function compileConsumer({ consumerDir, name, sourceFile, module, moduleResolution, types, env }) {
  const config = `tsconfig.${name}.json`;
  writeFileSync(
    join(consumerDir, config),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module,
          moduleResolution,
          lib: ["ES2022", "DOM", "DOM.Iterable"],
          types,
          strict: true,
          noUncheckedIndexedAccess: true,
          exactOptionalPropertyTypes: true,
          skipLibCheck: false,
          esModuleInterop: true,
          verbatimModuleSyntax: true,
          noEmitOnError: true,
          rootDir: ".",
          outDir: `types-${name}`
        },
        files: [sourceFile]
      },
      null,
      2
    )}\n`
  );
  execFileSync(
    process.execPath,
    [join(consumerDir, "node_modules/typescript/bin/tsc"), "-p", config],
    { cwd: consumerDir, env, stdio: "inherit" }
  );
  execFileSync(
    process.execPath,
    [join(consumerDir, `types-${name}`, sourceFile.replace(/\.ts$/, ".js"))],
    {
      cwd: consumerDir,
      env,
      stdio: "inherit"
    }
  );
}

/** Compile installed tarballs without workspace aliases or skipped library checks. */
export function verifyPackageTypes({ consumerDir, packageNames, env = process.env }) {
  const specifiers = publicTypeSpecifiers(consumerDir, packageNames);
  writeFileSync(join(consumerDir, "types-smoke.ts"), consumerSource(specifiers, packageNames));
  const physicsSource = browserPhysicsSource(packageNames);
  if (physicsSource) writeFileSync(join(consumerDir, "physics-types-smoke.ts"), physicsSource);
  const modes = [
    ["nodenext", "NodeNext", "NodeNext"],
    ["bundler", "ESNext", "Bundler"]
  ];
  if (physicsSource) {
    for (const [name, module, moduleResolution] of modes) {
      compileConsumer({
        consumerDir,
        name: `physics-${name}`,
        sourceFile: "physics-types-smoke.ts",
        module,
        moduleResolution,
        types: [],
        env
      });
    }
  }
  for (const [name, module, moduleResolution] of modes) {
    compileConsumer({
      consumerDir,
      name,
      sourceFile: "types-smoke.ts",
      module,
      moduleResolution,
      types: ["node"],
      env
    });
  }
  if (packageNames.includes("@gamekits/multiplayer-colyseus")) {
    verifyColyseusSdkRuntime({ consumerDir, env });
  }
  console.log(
    `Verified strict NodeNext and Bundler declarations for ${specifiers.length} public entries`
  );
}
