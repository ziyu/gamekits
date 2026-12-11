import { createAppHost } from "@gamekits/app-host";
import { createGame } from "@gamekits/game-runtime";
import { defineComponent } from "@gamekits/world";
import { createKootaWorld } from "@gamekits/world-koota";
import { createEventBus } from "@gamekits/event-bus";
import { createInputRouter } from "@gamekits/input-core";
import { createUiRuntime, type UiFocusScope } from "@gamekits/ui-core";
import shader from "./mesh.wgsl";

const Pose = defineComponent({ id: "survey.pose", create: () => ({ angle: 0.4 }) });
export function createSurvey(
  id: string,
  frames: {
    open(code: string, count: number): number;
    submit(slot: number, angle: number, flags: number): void;
    close(slot: number): void;
  },
  changed: () => void
) {
  const world = createKootaWorld(),
    entity = world.spawn(),
    ui = createUiRuntime();
  world.add(entity, Pose);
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
    if (e.phase !== "held") {
      console.info("viewport.input", e.phase, e.contextId);
      changed();
    }
  });
  const game = createGame({
    world,
    eventBus: createEventBus(),
    seed: id,
    modules: [
      {
        id: "survey",
        install({ systems }) {
          systems.register({
            id: "survey.spin",
            update({ delta }) {
              if (!state.paused) {
                world.get(entity, Pose)!.angle += (state.held ? 0.003 : 0.00055) * delta;
                state.steps++;
              }
            }
          });
        }
      }
    ]
  });
  const host = createAppHost({
    id,
    services: [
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
          start() {
            game.start();
            console.info("survey.start", game.clock.snapshot().ticks);
          },
          tick: (_, f) => game.tick(f.delta),
          stop() {
            game.stop();
            console.info("survey.stop", game.clock.snapshot().ticks);
          },
          dispose() {
            game.dispose();
            world.dispose();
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
  function action(type: "pause" | "color") {
    focus("ui");
    ui.dispatch({ type, source: "hud" });
    if (type === "pause") state.paused = !state.paused;
    else state.coral = !state.coral;
    if (activeSlot !== undefined) present(activeSlot);
    changed();
  }
  function select(x: number, y: number) {
    const a = world.get(entity, Pose)!.angle;
    // Orthographic ray against the rotated cube in object space. Clip-space coordinates are in stage-height units.
    const px = x / 0.42,
      py = y / 0.42,
      c = Math.cos(a),
      s = Math.sin(a),
      co = 0.9,
      si = 0.435,
      k = co * co + si * si;
    const origin = [px * c + (py * si * s) / k, (py * co) / k, px * s - (py * si * c) / k],
      dir = [(-co * s) / k, si / k, (co * c) / k];
    let lo = -Infinity,
      hi = Infinity;
    for (let i = 0; i < 3; i++) {
      const o = origin[i]!,
        d = dir[i]!;
      if (Math.abs(d) < 1e-7) {
        if (Math.abs(o) > 1) hi = -Infinity;
        continue;
      }
      const l = (-1 - o) / d,
        r = (1 - o) / d;
      lo = Math.max(lo, Math.min(l, r));
      hi = Math.min(hi, Math.max(l, r));
    }
    state.selected = lo <= hi;
    state.picks++;
    if (activeSlot !== undefined) present(activeSlot);
    changed();
    console.info("viewport.pick", state.picks, state.selected);
  }
  return {
    host,
    state,
    focus,
    action,
    open() {
      activeSlot = frames.open(shader, 42);
      present(activeSlot);
      return activeSlot;
    },
    close(slot: number) {
      activeSlot = undefined;
      frames.close(slot);
    },
    present,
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
