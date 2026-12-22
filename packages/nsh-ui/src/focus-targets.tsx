import { cleanup, context, type JSX } from "nsh";

type Target = { focus(): void };
type Handle = { node?: Target };

function createFocusTargets() {
  let focused: Handle | undefined;
  const viewports = new Set<Handle>();
  const dialogs: { trigger: Handle | undefined }[] = [];
  return {
    track(game = false) {
      const handle: Handle = {};
      if (game) viewports.add(handle);
      cleanup(() => {
        delete handle.node;
        if (focused === handle) focused = undefined;
        viewports.delete(handle);
      });
      return {
        ref(node: Target) {
          handle.node = node;
        },
        focus() {
          focused = handle;
        },
        current() {
          return focused === handle;
        }
      };
    },
    dialog() {
      const entry = { trigger: focused };
      dialogs.push(entry);
      return () => {
        const index = dialogs.indexOf(entry);
        if (index < 0) return;
        const above = dialogs[index + 1];
        dialogs.splice(index, 1);
        if (above) {
          above.trigger = entry.trigger;
          return;
        }
        const parent = dialogs.at(-1);
        // Restore after the host removes its focus trap. An intervening open owns the focus.
        requestAnimationFrame(() => {
          if (dialogs.at(-1) !== parent) return;
          const target =
            entry.trigger?.node ?? (!parent ? viewports.values().next().value?.node : undefined);
          target?.focus();
        });
      };
    }
  };
}
const WindowFocusTargets = context<ReturnType<typeof createFocusTargets> | undefined>(undefined);
export function FocusWindow(props: { children?: JSX.Element }) {
  const targets = createFocusTargets();
  return (
    <WindowFocusTargets.Provider value={targets}>{props.children}</WindowFocusTargets.Provider>
  );
}
export const useFocusTargets = () => WindowFocusTargets();
