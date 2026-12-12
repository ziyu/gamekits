import { cleanup, signal, type Accessor } from "nsh";
import type { AppHost } from "@gamekits/app-host";
import type { UiFocusScope, UiRuntime, UiRuntimeSnapshot } from "@gamekits/ui-core";

export function useUiSnapshot(uiRuntime: UiRuntime): Accessor<UiRuntimeSnapshot> {
  const current = signal<UiRuntimeSnapshot>(uiRuntime.snapshot());
  const unsubscribe = uiRuntime.subscribe(() => {
    current.set(uiRuntime.snapshot());
  });
  cleanup(() => unsubscribe());
  return current;
}

export function useUiFocusScope(uiRuntime: UiRuntime): Accessor<UiFocusScope> {
  const scope = signal<UiFocusScope>(uiRuntime.snapshot().focus.scope);
  const unsubscribe = uiRuntime.subscribe(() => {
    const next = uiRuntime.snapshot().focus.scope;
    if (next !== scope()) {
      scope.set(next);
    }
  });
  cleanup(() => unsubscribe());
  return scope;
}

export type ComposedNshSession<THost extends AppHost = AppHost> = {
  readonly host: THost;
  readonly ui: UiRuntime;
  dispose(): Promise<void>;
};

export function composeSession<THost extends AppHost>(options: {
  host: THost;
  ui: UiRuntime;
  onDispose?: () => void | Promise<void>;
}): ComposedNshSession<THost> {
  let disposed = false;
  return {
    host: options.host,
    ui: options.ui,
    async dispose() {
      if (disposed) return;
      disposed = true;
      await options.host.stop();
      await options.host.dispose();
      await options.onDispose?.();
    }
  };
}
