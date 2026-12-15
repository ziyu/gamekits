import { cleanup, signal, type Accessor } from "nsh";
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
