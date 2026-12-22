import {
  cleanup,
  effect,
  signal,
  Text,
  View,
  type GestureResponderEvent,
  type JSX,
  type StyleProp,
  type ViewRef,
  type ViewStyle
} from "nsh";
import type { UiRuntime } from "@gamekits/ui-core";
import type { ViewportRendererStatus, ViewportSession } from "@gamekits/ui-kit/contract";
import type { NshInputSource } from "./input/nsh-input-source";
import { ViewportImage } from "./window";
import { useWindowFocus } from "./AppSessions";
import { useUiFocusScope } from "./ui-runtime";
import { useFocusTargets } from "./focus-targets";

export type GameViewportProps = {
  session: ViewportSession;
  label: string;
  captureKeys: readonly string[];
  interactive?: boolean;
  uiRuntime?: UiRuntime;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  children?: JSX.Element;
};

export function GameViewport(props: GameViewportProps) {
  const interactive = props.interactive !== false;
  const session = props.session;
  const input = session.input as NshInputSource | undefined;
  const sink = input?.sink;
  const focused = useWindowFocus();
  const rendererStatus = signal<ViewportRendererStatus | undefined>(undefined);
  const unsubStatus = session.surface.subscribeStatus?.((status) => {
    session.onStatus?.(status);
    rendererStatus.set(status);
  });

  const target = interactive ? useFocusTargets()?.track(true) : undefined;
  let hasFocus = false;
  let view: ViewRef | undefined;
  let w = 0;
  let h = 0;

  const focusScope = props.uiRuntime ? useUiFocusScope(props.uiRuntime) : undefined;
  const isGameInputBlocked = (): boolean => {
    const scope = focusScope?.();
    return !focused() || scope === "modal" || scope === "text-input" || scope === "devtools";
  };

  function clearInput() {
    sink?.cancelAll();
    if (
      hasFocus &&
      (!target || target.current()) &&
      (!props.uiRuntime || props.uiRuntime.focus().scope === "game")
    )
      session.focus("none");
    hasFocus = false;
  }

  effect(() => {
    if (interactive && isGameInputBlocked()) clearInput();
  });
  cleanup(() => {
    clearInput();
    unsubStatus?.();
  });

  return (
    <View style={[{ flex: 1, overflow: "hidden", position: "relative" }, props.style]}>
      <ViewportImage surface={session.surface} />
      <View
        ref={(node) => {
          view = node;
          target?.ref(node);
        }}
        testID={props.testID ?? "stage"}
        {...(interactive ? { role: "button" as const } : {})}
        accessibilityLabel={props.label}
        focusable={interactive}
        style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
        onLayout={({ bounds }) => {
          w = bounds.size.width;
          h = bounds.size.height;
          sink?.setViewportTransform({
            viewWidth: w,
            viewHeight: h,
            logicalWidth: session.logicalSize?.width,
            logicalHeight: session.logicalSize?.height
          });
          if (w > 0 && h > 0) {
            session.resize?.(w, h);
          }
        }}
        onFocus={() => {
          if (interactive && !isGameInputBlocked()) {
            hasFocus = true;
            target?.focus();
            session.focus("game");
            sink?.setScope("game");
          }
        }}
        onBlur={clearInput}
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
          if (!interactive || isGameInputBlocked() || e.pressedButton) return;
          sink?.mouseMove(e);
        }}
        onWheel={(e) => {
          if (!interactive || isGameInputBlocked()) return;
          sink?.wheel(e);
        }}
        {...(interactive && {
          onTouchStart: (e: GestureResponderEvent) => {
            if (isGameInputBlocked()) return;
            view?.focus();
            session.focus("game");
            sink?.setScope("game");
            sink?.pointer("pressed", e);
          },
          onTouchMove: (e: GestureResponderEvent) => {
            if (!isGameInputBlocked()) sink?.pointer("moved", e);
          },
          onTouchEnd: (e: GestureResponderEvent) => {
            if (!isGameInputBlocked()) sink?.pointer("released", e);
          },
          onTouchCancel: (e: GestureResponderEvent) => sink?.pointer("cancelled", e)
        })}
        captureKeys={props.captureKeys}
        onKeyDown={(e) => {
          if (isGameInputBlocked()) return;
          if (!e.repeat) {
            session.key(e.key, true);
            sink?.keyDown(e);
          }
        }}
        onKeyUp={(e) => {
          if (isGameInputBlocked()) return;
          session.key(e.key, false);
          sink?.keyUp(e);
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
