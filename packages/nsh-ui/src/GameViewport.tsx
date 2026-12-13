import {
  cleanup,
  effect,
  lifecycle,
  signal,
  Text,
  View,
  type JSX,
  type StyleProp,
  type ViewRef,
  type ViewStyle
} from "nsh";
import type { AppHost } from "@gamekits/app-host";
import type { UiRuntime } from "@gamekits/ui-core";
import type { NshInputSink } from "./input/nsh-input-source";

export type ViewportRendererStatus =
  | { state: "ready"; backend: string; format?: string }
  | { state: "unavailable"; backend: "none"; reason: string };

export interface ViewportSession {
  host: AppHost;
  open(): number;
  present(slot: number): void;
  close(slot: number): void;
  focus(scope: "none" | "game"): void;
  key(key: string, down: boolean): void;
  pick(x: number, y: number): void;
  resize?(width: number, height: number): void;
  inputSink?: NshInputSink | undefined;
  logicalSize?: { width: number; height: number } | undefined;
  subscribeStatus?:
    | ((slot: number, listener: (status: ViewportRendererStatus) => void) => () => void)
    | undefined;
}

/**
 * Owns one injected GPU/canvas surface slot and a single rAF tick pump into AppHost.
 * Strictly obeys ADR 0068: never imports `driver-wgpu`, `gpuView`, or WebGPU directly.
 */
export function GameViewport(props: {
  session: ViewportSession;
  surface: (props: { slot: number; style: { flex: number } }) => JSX.Element;
  label: string;
  captureKeys: readonly string[];
  interactive?: boolean;
  uiRuntime?: UiRuntime;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  children?: JSX.Element;
}) {
  const interactive = props.interactive !== false;
  const Surface = props.surface;
  const session = props.session;
  const slot = session.open();
  const ready = signal(false);
  const rendererStatus = signal<ViewportRendererStatus | undefined>(undefined);
  const unsubStatus = session.subscribeStatus?.(slot, (status) => {
    rendererStatus.set(status);
  });

  let view: ViewRef | undefined;
  let w = 0;
  let h = 0;
  let generation = 0;
  let raf: number | undefined;
  let previous: number | undefined;

  const isGameInputBlocked = (): boolean => {
    const scope = props.uiRuntime?.snapshot().focus.scope;
    return scope === "modal" || scope === "text-input" || scope === "devtools";
  };

  function cancel() {
    generation += 1;
    if (raf !== undefined) cancelAnimationFrame(raf);
    raf = previous = undefined;
    session.inputSink?.cancelAll();
    session.focus("none");
  }

  effect(() => {
    if (lifecycle() !== "active") {
      session.inputSink?.cancelAll();
      session.focus("none");
    }
  });

  effect(() => {
    const visible = lifecycle() !== "background" && ready();
    cancel();
    if (!visible) {
      void session.host.stop();
      return;
    }
    const current = generation;
    void (async () => {
      await session.host.boot();
      if (generation !== current) return;
      session.resize?.(w, h);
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
    unsubStatus?.();
    session.close(slot);
    void session.host.dispose();
  });

  return (
    <View style={[{ flex: 1, overflow: "hidden", position: "relative" }, props.style]}>
      <Surface slot={slot} style={{ flex: 1 }} />
      <View
        ref={(node) => {
          view = node;
        }}
        testID={props.testID ?? "stage"}
        {...(interactive ? { role: "button" as const } : {})}
        accessibilityLabel={props.label}
        focusable={interactive}
        style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
        onLayout={({ bounds }) => {
          w = bounds.size.width;
          h = bounds.size.height;
          session.inputSink?.setViewportTransform({
            viewWidth: w,
            viewHeight: h,
            logicalWidth: session.logicalSize?.width,
            logicalHeight: session.logicalSize?.height
          });
          if (w > 0 && h > 0) {
            session.resize?.(w, h);
          }
          ready.set(w > 0 && h > 0);
        }}
        onFocus={() => {
          if (!isGameInputBlocked()) {
            session.focus("game");
            session.inputSink?.setScope("game");
          }
        }}
        onBlur={() => {
          session.inputSink?.cancelAll();
          session.focus("none");
        }}
        onPressDown={(e) => {
          if (!interactive || isGameInputBlocked()) return;
          view?.focus();
          session.focus("game");
          session.inputSink?.setScope("game");
          session.inputSink?.pressDown(e, "left");
        }}
        onPressUp={(e) => {
          if (!interactive || isGameInputBlocked()) return;
          session.inputSink?.pressUp(e, "left");
        }}
        onPress={(e) => {
          if (!interactive || h <= 0 || isGameInputBlocked()) return;
          view?.focus();
          session.focus("game");
          session.pick(
            e.clickCount === 0 ? 0 : (2 * e.position.x - w) / h,
            e.clickCount === 0 ? 0 : 1 - (2 * e.position.y) / h
          );
        }}
        onMouseMove={(e) => {
          if (!interactive || isGameInputBlocked()) return;
          session.inputSink?.mouseMove(e);
        }}
        onMouseUp={(e) => {
          if (isGameInputBlocked()) return;
          session.inputSink?.mouseUp(e);
        }}
        onMouseLeave={() => {
          session.inputSink?.cancelAll();
        }}
        onWheel={(e) => {
          if (isGameInputBlocked()) return;
          session.inputSink?.wheel(e);
        }}
        onTouchStart={(e) => {
          if (isGameInputBlocked()) return;
          view?.focus();
          session.focus("game");
          session.inputSink?.touchStart(e);
        }}
        onTouchMove={(e) => {
          if (isGameInputBlocked()) return;
          session.inputSink?.touchMove(e);
        }}
        onTouchEnd={(e) => {
          session.inputSink?.touchEnd(e);
        }}
        onTouchCancel={(e) => {
          session.inputSink?.touchCancel(e);
        }}
        captureKeys={props.captureKeys}
        onKeyDown={(e) => {
          if (isGameInputBlocked()) return;
          if (!e.repeat) {
            session.key(e.key, true);
            session.inputSink?.keyDown(e);
          }
        }}
        onKeyUp={(e) => {
          session.key(e.key, false);
          session.inputSink?.keyUp(e);
        }}
      />
      <If when={rendererStatus()?.state === "unavailable"}>
        <View
          testID="viewport-renderer-unavailable"
          role="alert"
          style={{
            position: "absolute",
            left: 16,
            right: 16,
            bottom: 16,
            padding: 12,
            borderRadius: 10,
            backgroundColor: "rgba(38, 16, 22, 0.94)",
            borderWidth: 1,
            borderColor: "#e05862",
            gap: 4
          }}
        >
          <Text style={{ color: "#ffd8dc", fontSize: 13, fontWeight: "700" }}>
            WebGPU Renderer Unavailable
          </Text>
          <Text style={{ color: "#f6c6cc", fontSize: 12 }}>
            {(() => {
              const s = rendererStatus();
              return s?.state === "unavailable" ? s.reason : "";
            })()}
          </Text>
        </View>
      </If>
      {props.children}
    </View>
  );
}
