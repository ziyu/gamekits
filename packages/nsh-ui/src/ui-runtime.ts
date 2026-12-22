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
  const scope = signal<UiFocusScope>(uiRuntime.focus().scope);
  const unsubscribe = uiRuntime.subscribe(() => {
    // A synchronous subscriber runs inside the publisher's effect. Signal.set already skips equal values.
    scope.set(uiRuntime.focus().scope);
  });
  cleanup(() => unsubscribe());
  return scope;
}
