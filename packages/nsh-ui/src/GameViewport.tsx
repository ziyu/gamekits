import { cleanup, effect, lifecycle, signal, View, type JSX, type ViewRef } from "nsh";
import type { AppHost } from "@gamekits/app-host";

export interface ViewportSession {
  host: AppHost;
  open(): number;
  present(slot: number): void;
  close(slot: number): void;
  focus(scope: "none" | "game"): void;
  key(key: string, down: boolean): void;
  pick(x: number, y: number): void;
}

/** Owns one surface and one frame request. NSH delivers press coordinates in layout points. */
export function GameViewport(props: {
  session: ViewportSession;
  surface: (props: { slot: number; style: { flex: number } }) => JSX.Element;
  label: string;
  captureKeys: readonly string[];
}) {
  const Surface = props.surface;
  const session = props.session;
  const slot = session.open();
  const ready = signal(false);
  let view: ViewRef | undefined;
  let w = 0,
    h = 0,
    generation = 0,
    raf: number | undefined,
    previous: number | undefined;
  function cancel() {
    generation++;
    if (raf !== undefined) cancelAnimationFrame(raf);
    raf = previous = undefined;
    session.focus("none");
  }
  effect(() => {
    const active = lifecycle() === "active" && ready();
    cancel();
    if (!active) {
      void session.host.stop();
      return;
    }
    const current = generation;
    void (async () => {
      await session.host.boot();
      if (generation !== current) return;
      await session.host.start();
      if (generation !== current) return;
      const frame = (now: number) => {
        if (generation !== current) return;
        session.host.tick(
          previous === undefined ? 0 : Math.min(50, Math.max(0, now - previous)),
          now
        );
        previous = now;
        session.present(slot);
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    })().catch((e) => console.error("gamekits.viewport boot", String(e)));
  });
  cleanup(() => {
    cancel();
    session.close(slot);
    void session.host.dispose();
  });
  return (
    <View style={{ flex: 1, overflow: "hidden" }}>
      <Surface slot={slot} style={{ flex: 1 }} />
      <View
        ref={(node) => (view = node)}
        testID="stage"
        role="button"
        accessibilityLabel={props.label}
        focusable
        style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
        onLayout={({ bounds }) => {
          w = bounds.size.width;
          h = bounds.size.height;
          ready.set(w > 0 && h > 0);
        }}
        onFocus={() => session.focus("game")}
        onBlur={() => session.focus("none")}
        onPress={(e) => {
          if (h <= 0) return;
          view?.focus();
          session.focus("game");
          session.pick(
            e.clickCount === 0 ? 0 : (2 * e.position.x - w) / h,
            e.clickCount === 0 ? 0 : 1 - (2 * e.position.y) / h
          );
        }}
        captureKeys={props.captureKeys}
        onKeyDown={(e) => {
          if (!e.repeat) session.key(e.key, true);
        }}
        onKeyUp={(e) => session.key(e.key, false)}
      />
    </View>
  );
}
