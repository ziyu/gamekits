import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import pins from "../../../scripts/nsh/pins.json" with { type: "json" };

const source = resolve(process.argv[2] ?? ".nsh-cache/baseline-sandbox/src");
const output = resolve(process.argv[3] ?? ".nsh-cache/w1/aws/frozen-replay.js");
assert.equal(
  execFileSync("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" }).trim(),
  pins.gamekits
);
assert.equal(execFileSync("git", ["diff", "HEAD", "--"], { cwd: source, encoding: "utf8" }), "");
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");

await build({
  absWorkingDir: source,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  tsconfig: resolve(source, "tsconfig.base.json"),
  outfile: output,
  stdin: {
    resolveDir: source,
    loader: "ts",
    sourcefile: "w1-frozen-replay-input.ts",
    contents: `
import { createEventBus } from "@gamekits/event-bus";
import { createGasModule, createGasTraceStore, createGasTcaDefinitions, type GasRuntime } from "@gamekits/gas";
import { initRapier3dPhysicsBackend } from "@gamekits/physics-rapier3d";
import { createTcaModule, createTcaTraceStore, mergeTcaDefinitionSets } from "@gamekits/tca";
import { createKootaWorld } from "@gamekits/world-koota";
import { createMemoryRenderer } from "./packages/test-utils/src/renderer/memory-renderer";
import {
  createSandboxDataRegistry,
  createSandboxRuntime,
  SANDBOX_RENDER_SIZE
} from "./apps/sandbox/src/game";
import { createSandboxTcaDefinitions } from "./apps/sandbox/src/game/modules/sandbox-tca-definitions";
import { characterControllerLabIntent } from "./apps/sandbox/src/scenes/character-controller-lab/motor";
import { createCharacterControllerLab } from "./apps/sandbox/src/scenes/character-controller-lab/runtime";
import { replayW1PlatformRides } from ${JSON.stringify(resolve("apps/sandbox/test/w1-platform-replay.ts"))};

const world = createKootaWorld();
const renderer = createMemoryRenderer("frozen-w1-parity");
const dataRegistry = createSandboxDataRegistry();
const tcaTraceStore = createTcaTraceStore({ limit: 20 });
const gasTraceStore = createGasTraceStore({ limit: 30 });
let gas: GasRuntime | undefined;
let time = 0;
const eventBus = createEventBus({ clock: () => Math.round(time) });
const sandbox = createSandboxRuntime({
  seed: "tiny-camp-dev-seed", renderer, world, dataRegistry, eventBus,
  renderSize: SANDBOX_RENDER_SIZE, tcaTraceStore, gasTraceStore, gasRuntime: () => gas,
  modules: [
    createGasModule({ id: "sandbox.gas", dataRegistry, traceStore: gasTraceStore, onRuntime: (value) => { gas = value; } }),
    createTcaModule({ id: "sandbox.tca", dataRegistry, traceStore: tcaTraceStore,
      definitions: mergeTcaDefinitionSets(createSandboxTcaDefinitions(), createGasTcaDefinitions({ runtime: () => gas }))
    })
  ]
});
const delta = 1000 / 60;
const stepTo = (tick: number) => {
  while (sandbox.runtime.clock.snapshot().ticks < tick) {
    time += delta;
    sandbox.runtime.tick(delta);
  }
};
let tinyCamp;
try {
  await renderer.boot(SANDBOX_RENDER_SIZE);
  sandbox.runtime.start();
  stepTo(1);
  const state = sandbox.snapshot();
  const worker = state.entities.find((entity) => entity.role === "worker");
  if (!worker) throw new Error("Frozen Tiny Camp worker missing");
  stepTo(21);
  const selected = sandbox.snapshot({ selectedActorId: worker.actorId, selectedEntityId: worker.id });
  stepTo(31);
  eventBus.emit("input.action", { actionId: "game.confirm", phase: "pressed", source: "sandbox.ui", actorId: worker.actorId }, "sandbox.input");
  stepTo(41);
  const afterConfirm = sandbox.snapshot();
  tinyCamp = {
    initial: { tick: state.clock.ticks, entities: state.entities.length, actors: state.gasActors.length },
    afterSelect: { tick: selected.clock.ticks, selection: String(selected.selected?.entityId) },
    afterConfirm: { tick: afterConfirm.clock.ticks, objectiveProgress: Math.round(afterConfirm.objective.progress),
      tcaTraceCount: afterConfirm.tcaTraces.length, gasTraceCount: afterConfirm.gasTraces.length }
  };
} finally {
  sandbox.runtime.dispose();
  renderer.destroy();
  world.dispose();
}
const lab = createCharacterControllerLab(await initRapier3dPhysicsBackend());
let platformRides;
try {
  platformRides = replayW1PlatformRides({
    prepare() { lab.reset(); lab.moveToStation("platform"); },
    step(axes) { lab.setIntent(characterControllerLabIntent(axes)); return lab.singleStep(); }
  });
} finally {
  lab.dispose();
}
export const report = { commit: ${JSON.stringify(pins.gamekits)}, tinyCamp, platformRides };
`
  }
});
console.log(output);
