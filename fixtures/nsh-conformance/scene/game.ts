import { createAppHost } from "@gamekits/app-host";
import { createGame } from "@gamekits/game-runtime";
import { defineComponent } from "@gamekits/world";
import { createKootaWorld } from "@gamekits/world-koota";
import { createEventBus } from "@gamekits/event-bus";
import { createInputRouter } from "@gamekits/input-core";
import { createUiRuntime, type UiFocusScope } from "@gamekits/ui-core";
import shader from "./mesh.wgsl";
import { instrumentPhysics, FIXED_MS } from "./physics";
import type { SurveyPhysics } from "@gamekits/nsh-profile/physics";
import { servicesProfile } from "@gamekits/nsh-profile/services";
import { createFieldServices } from "../services/field-services";
export { createTargetPlatform } from "@gamekits/nsh-profile/platform";
export { loadPhysics } from "@gamekits/nsh-profile/physics";
export type { SurveyPhysics } from "@gamekits/nsh-profile/physics";

const Pose = defineComponent({ id: "survey.pose", create: () => ({ angle: 0.4 }) });
export function createSurvey(
  id: string,
  frames: {
    open(code: string, count: number): number;
    submit(slot: number, angle: number, flags: number): void;
    close(slot: number): void;
  },
  physics: SurveyPhysics,
  changed: () => void
) {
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
  const field =
    servicesProfile &&
    createFieldServices(
      id,
      servicesProfile(id),
      state,
      () => game.clock.snapshot(),
      (s) => game.clock.restore(s),
      changed
    );
  const host = createAppHost({
    id,
    services: [
      ...(field
        ? [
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
            }
          ]
        : []),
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
            activeSlot = frames.open(shader, 42);
            present(activeSlot);
          },
          start() {
            game.start();
            console.info("survey.start", game.clock.snapshot().ticks);
          },
          tick(_, frame) {
            game.tick(frame.delta);
            if (activeSlot !== undefined) present(activeSlot);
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
              if (activeSlot !== undefined) frames.close(activeSlot);
              activeSlot = undefined;
            }
            ui.clear();
            console.info("survey.disposed", world.isDisposed());
          }
        }
      }
    ]
  });
  let seq = 0;
  let activeSlot: number | undefined;
  function present(slot: number) {
    frames.submit(slot, world.get(entity, Pose)!.angle, +state.coral + 2 * +state.selected);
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
    if (activeSlot !== undefined) present(activeSlot);
    changed();
  }
  function select(x: number, y: number) {
    state.selected = instrument.pick(x, y);
    state.picks++;
    if (activeSlot !== undefined) present(activeSlot);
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
    get slot() {
      if (activeSlot === undefined) throw Error("Survey surface is not available");
      return activeSlot;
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
