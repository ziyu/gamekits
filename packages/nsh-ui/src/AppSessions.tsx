import { cleanup, context, signal, Text, type JSX } from "nsh";
import type { NshPlatformRuntime } from "@gamekits/platform-nsh";
import type { UiRuntime } from "@gamekits/ui-core";
import {
  createSessionDriver,
  type AppSession,
  type SessionDriver,
  type SessionObserver
} from "./app-session";

const Sessions = context<SessionDriver | undefined>(undefined);
const Focused = context<() => boolean>(() => true);
export const SessionObserverContext = context<SessionObserver | undefined>(undefined);

export function AppSessions(props: {
  platform: NshPlatformRuntime;
  uiRuntime?: UiRuntime;
  children?: JSX.Element;
}) {
  const platform = props.platform;
  const driver = createSessionDriver(
    platform,
    { request: (frame) => requestAnimationFrame(frame), cancel: (id) => cancelAnimationFrame(id) },
    SessionObserverContext() ?? ((event, host) => console.info("gamekits.session", event, host.id))
  );
  const focused = signal(platform.lifecycleState() === "active");
  const unsubscribe = platform.subscribe(() => {
    const active = platform.lifecycleState() === "active";
    focused.set(active);
    if (!active && props.uiRuntime?.focus().scope === "game") {
      props.uiRuntime.setFocus({ scope: "none", reason: "window.blur" });
    }
  });
  cleanup(() => {
    unsubscribe();
    driver.disconnect();
  });
  return (
    <Sessions.Provider value={driver}>
      <Focused.Provider value={focused}>{props.children}</Focused.Provider>
    </Sessions.Provider>
  );
}

export function useWindowFocus() {
  return Focused();
}

export function useAppSession<T extends AppSession>(
  open: () => T | Promise<T>,
  draw: (session: T) => void = () => {}
) {
  const driver = Sessions();
  if (!driver) throw new Error("A game session requires an AppSessions window");
  const current = signal<T | undefined>(undefined);
  const error = signal("");
  cleanup(
    driver.mount(
      open,
      (session) => current.set(session),
      draw,
      (cause) => {
        current.set(undefined);
        error.set(cause instanceof Error ? cause.message : String(cause));
      }
    )
  );
  return { current, error, ready: () => current() !== undefined };
}

export function SessionView<T extends AppSession>(props: {
  open: () => T | Promise<T>;
  render: (session: T) => JSX.Element;
}) {
  const session = useAppSession(props.open);
  return (
    <If when={session.current()} else={<Text>{session.error()}</Text>}>
      {(current) => props.render(current())}
    </If>
  );
}
