import type {
  NshDimensionsLike,
  NshLifecycleState,
  NshPlatformRuntime,
  NshWindowState
} from "./types";

/** Desktop focus is per window. A visible, inactive window still presents frames. */
export function createNshWindowObserver(runtime: NshPlatformRuntime) {
  let initialized = false;
  return (state: NshLifecycleState, window: NshWindowState | null, size: NshDimensionsLike) => {
    const previous = runtime.windowSnapshot();
    const minimized = window?.minimized ?? false;
    const visible = !minimized && (window?.visible ?? true) && state !== "background";
    // GTK can report an inactive application while its own window has keyboard focus.
    const focused = visible && (window?.focused ?? state === "active");
    const next = !visible ? "background" : focused ? "active" : "inactive";
    if (runtime.lifecycleState() !== next) {
      runtime.emitEvent(
        next === "active" ? { type: "resume", state: next } : { type: "suspend", state: next }
      );
    }
    if (
      !initialized ||
      previous.focused !== focused ||
      previous.visible !== visible ||
      previous.minimized !== minimized
    ) {
      runtime.emitEvent({ type: "window", window: { focused, visible, minimized } });
    }
    if (
      !initialized ||
      previous.width !== size.width ||
      previous.height !== size.height ||
      previous.scale !== size.scale
    ) {
      runtime.emitEvent({ type: initialized ? "resize" : "ready", size });
    }
    initialized = true;
  };
}
