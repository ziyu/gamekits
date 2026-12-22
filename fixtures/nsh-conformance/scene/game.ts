import { createAppHost } from "@gamekits/app-host";
import { createGame } from "@gamekits/game-runtime";
import { defineComponent } from "@gamekits/world";
import { createKootaWorld } from "@gamekits/world-koota";
import { createEventBus } from "@gamekits/event-bus";
import { createInputRouter } from "@gamekits/input-core";
import { createUiRuntime, type UiFocusScope } from "@gamekits/ui-core";
import shader from "./mesh.wgsl";
import { instrumentPhysics, FIXED_MS } from "./physics";
import { profile } from "@app/profile";
import { createFieldServices } from "../services/field-services";
export const { loadPhysics } = profile.adapters;
export type PhysicsBackends = Awaited<ReturnType<typeof loadPhysics>>;

const Pose = defineComponent({ id: "survey.pose", create: () => ({ angle: 0.4 }) });
export function createSurvey(id: string, physics: PhysicsBackends, changed: () => void) {
  const world = createKootaWorld(),
    entity = world.spawn(),
    ui = createUiRuntime();
  world.add(entity, Pose);
  const instrument = (() => {
    try {
      return instrumentPhysics(physics);
    } catch (error) {
      world.dispose();
      throw error;
    }
  })();
  const state = { paused: false, coral: false, selected: false, picks: 0, held: false, steps: 0 };
  const input = createInputRouter({
    defaultContexts: [{ id: "stage", priority: 1, scopes: ["viewport"] }]
  });
  input.registerAction({
    id: "turn",
    name: "Turn right",
    scopes: ["viewport"],
    defaultBindings: [{ device: "keyboard", code: "ArrowRight" }]
  });
  input.registerAction({
    id: "select",
    name: "Select beacon",
    scopes: ["viewport"],
    defaultBindings: [{ device: "virtual", code: "activate", phase: "pressed" }]
  });
  const off = input.onAction((e) => {
    if (e.actionId === "select") {
      select(e.input.x!, e.input.y!);
      return;
    }
    state.held = e.phase === "pressed" || e.phase === "held";
    instrument.turn(state.held);
    if (e.phase !== "held") {
      console.info("viewport.input", e.phase, e.contextId);
      changed();
    }
  });
  const game = createGame({
    world,
    eventBus: createEventBus(),
    seed: id,
    timing: { mode: "fixed", stepMs: FIXED_MS, maxStepsPerTick: 3 },
    modules: [
      {
        id: "survey",
        install({ systems }) {
          systems.register({
            id: "survey.spin",
            update() {
              if (!state.paused) {
                world.get(entity, Pose)!.angle = instrument.step();
                state.steps++;
                if (state.steps % 12 === 0) changed();
              }
            }
          });
        }
      }
    ]
  });
  const saves = profile.adapters.createSaveStore({ namespace: id, maxSaveBytes: 1 << 20 });
  const field = createFieldServices(
    id,
    { ...profile.adapters.createAudio(), store: saves.store, closeStore: saves.close },
    state,
    () => game.clock.snapshot(),
    (s) => game.clock.restore(s),
    changed
  );
  const host = createAppHost({
    id,
    services: [
      {
        key: { id: "asset" },
        service: field.assets,
        lifecycle: { id: "asset", dispose: field.releaseAssets }
      },
      {
        key: { id: "save" },
        service: field.save,
        lifecycle: { id: "save", dispose: field.closeStore }
      },
      {
        key: { id: "audio" },
        service: field.audio,
        lifecycle: {
          id: "audio",
          dependencies: ["asset"],
          start: field.start,
          stop: field.stop,
          tick: (_ctx: unknown, f: { delta: number }) => field.tick(f.delta),
          dispose: field.dispose
        }
      },
      {
        key: { id: "input" },
        service: input,
        lifecycle: {
          id: "input",
          stop: () => {
            input.cancelAll();
          },
          dispose: off
        }
      },
      {
        key: { id: "game" },
        service: game,
        lifecycle: {
          id: "game",
          dependencies: ["input"],
          boot() {
            viewport = profile.adapters.openShader(shader, 42);
            present();
          },
          start() {
            game.start();
            console.info("survey.start", game.clock.snapshot().ticks);
          },
          tick(_, frame) {
            game.tick(frame.delta);
            present();
          },
          stop() {
            game.stop();
            console.info("survey.stop", game.clock.snapshot().ticks);
          },
          dispose() {
            try {
              game.dispose();
              instrument.dispose();
            } finally {
              world.dispose();
              viewport?.dispose();
              viewport = undefined;
            }
            ui.clear();
            console.info("survey.disposed", world.isDisposed());
          }
        }
      }
    ]
  });
  let seq = 0;
  let viewport: ReturnType<typeof profile.adapters.openShader> | undefined;
  function present() {
    viewport?.submit(world.get(entity, Pose)!.angle, +state.coral + 2 * +state.selected);
  }
  function focus(scope: UiFocusScope) {
    if (ui.focus().scope === scope) return;
    ui.setFocus({ scope });
    if (scope !== "game") input.cancelAll();
  }
  function action(type: "pause" | "color" | "drop") {
    focus("ui");
    ui.dispatch({ type, source: "hud" });
    if (type === "pause") state.paused = !state.paused;
    else if (type === "drop") instrument.launch();
    else state.coral = !state.coral;
    present();
    changed();
  }
  function select(x: number, y: number) {
    state.selected = instrument.pick(x, y);
    state.picks++;
    present();
    changed();
    console.info("viewport.pick", state.picks, state.selected);
  }
  return {
    host,
    field,
    state,
    focus,
    action,
    readPhysics: instrument.read,
    get surface() {
      if (!viewport) throw Error("Survey surface is not available");
      return viewport.surface;
    },
    pick(x: number, y: number) {
      if (ui.focus().scope === "game")
        input.handle({
          id: String(++seq),
          device: "virtual",
          code: "activate",
          phase: "pressed",
          scope: "viewport",
          timestamp: Date.now(),
          x,
          y
        });
    },
    key(key: string, down: boolean) {
      if (ui.focus().scope !== "game" || key !== "ArrowRight") return;
      input.handle({
        id: String(++seq),
        device: "keyboard",
        code: key,
        phase: down ? "pressed" : "released",
        scope: "viewport",
        timestamp: Date.now()
      });
    }
  };
}
