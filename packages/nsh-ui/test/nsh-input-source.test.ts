import { describe, expect, it } from "vitest";
import { createInputRouter, type NormalizedInputEvent } from "@gamekits/input-core";
import { createNshInputSource, projectViewportPoint } from "@gamekits/nsh-ui/input";

describe("@gamekits/nsh-ui/input", () => {
  it("projects letterboxed viewport coordinates without double-scaling DPR", () => {
    // 1000x500 view fitting an 800x600 logical stage -> scale = 500/600, width = 666.667, offsetX = 166.667
    const center = projectViewportPoint(
      { x: 500, y: 250 },
      { viewWidth: 1000, viewHeight: 500, logicalWidth: 800, logicalHeight: 600 }
    );
    expect(center.inside).toBe(true);
    expect(center.x).toBeCloseTo(400, 3);
    expect(center.y).toBeCloseTo(300, 3);

    const pillarbox = projectViewportPoint(
      { x: 10, y: 250 },
      { viewWidth: 1000, viewHeight: 500, logicalWidth: 800, logicalHeight: 600 }
    );
    expect(pillarbox.inside).toBe(false);
    expect(pillarbox.x).toBeLessThan(0);
  });

  it("normalizes keyboard, mouse, wheel, touch events and cancels held inputs on blur/scope loss", () => {
    const received: NormalizedInputEvent[] = [];
    const router = createInputRouter();
    let now = 100;
    const source = createNshInputSource({
      scope: "game",
      clock: () => (now += 10),
      viewportTransform: { viewWidth: 800, viewHeight: 600 },
      onInput: (event) => {
        received.push(event);
        router.handle(event);
      }
    });

    source.start();
    // Auto-repeat keyDown is suppressed; single press reaches input-core.
    source.sink.keyDown({ key: "w", code: "KeyW", modifiers: { shift: true } });
    source.sink.keyDown({ key: "w", code: "KeyW", repeat: true });
    const mouse = { identifier: 0, pointerType: "mouse", locationX: 120, locationY: 80 } as const;
    source.sink.pointer("pressed", mouse);
    source.sink.pointer("moved", { ...mouse, locationX: 150, locationY: 95 });
    source.sink.wheel({ position: { x: 150, y: 95 }, delta: { x: 0, y: 2 }, deltaMode: "lines" });
    const touch = { identifier: 1, pointerType: "touch", locationX: 200, locationY: 100 } as const;
    source.sink.pointer("pressed", touch);
    source.sink.pointer("moved", { ...touch, locationX: 220, locationY: 115 });

    // Blur / modal focus cancels all held keys, buttons, and touches so nothing sticks.
    source.sink.setScope("none");

    expect(received.filter((e) => e.device === "keyboard" && e.phase === "pressed")).toHaveLength(
      1
    );
    expect(received.find((e) => e.phase === "moved" && e.device === "mouse")).toMatchObject({
      dx: 30,
      dy: 15,
      button: "MouseLeft",
      scope: "game"
    });
    expect(received.find((e) => e.phase === "scrolled")).toMatchObject({
      wheelDelta: 32,
      dy: 32
    });
    expect(received.find((e) => e.device === "touch" && e.phase === "moved")).toMatchObject({
      dx: 20,
      dy: 15,
      pointerId: "1"
    });
    const cancels = received.filter((e) => e.phase === "cancelled");
    expect(cancels.map((c) => c.device).sort()).toEqual(["keyboard", "mouse", "touch"]);

    source.destroy();
  });

  it("ends only the tracked pointer on release or cancellation and does not restart on stale motion", () => {
    const received: NormalizedInputEvent[] = [];
    const source = createNshInputSource({ onInput: (event) => received.push(event) });
    const mouse = { identifier: 1, pointerType: "mouse", locationX: 30, locationY: 40 } as const;
    const move = { ...mouse, locationX: -45 };
    source.start();
    source.sink.pointer("pressed", mouse);
    source.sink.pointer("moved", move);
    source.sink.pointer("released", move);
    source.sink.pointer("moved", mouse);
    source.sink.pointer("pressed", { ...mouse, identifier: 2 });
    source.sink.pointer("cancelled", { ...move, identifier: 2 });
    source.sink.pointer("released", { ...move, identifier: 2 });
    source.sink.pointer("pressed", { ...mouse, identifier: 3 });
    source.sink.cancelAll();
    source.sink.pointer("moved", { ...move, identifier: 3 });

    expect(received.map(({ phase, pointerId }) => [phase, pointerId])).toEqual([
      ["pressed", "1"],
      ["moved", "1"],
      ["released", "1"],
      ["pressed", "2"],
      ["cancelled", "2"],
      ["pressed", "3"],
      ["cancelled", "3"]
    ]);
    expect(received[1]).toMatchObject({ device: "mouse", button: "MouseLeft", dx: -75 });
  });
});
