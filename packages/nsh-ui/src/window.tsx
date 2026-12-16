import { context, type JSX } from "nsh";
import type { ViewportSurface } from "@gamekits/ui-kit/contract";
import type { WindowEvents } from "./app-session";

type WindowBindings = {
  platform: WindowEvents;
  Surface?: (props: { slot: number; style: { flex: number } }) => JSX.Element;
};
export const WindowContext = context<WindowBindings | undefined>(undefined);
export function useWindowBindings() {
  const bindings = WindowContext();
  if (!bindings) throw Error("Missing window bindings");
  return bindings;
}

export type ViewportImageProps = { surface: ViewportSurface };
export function ViewportImage(props: ViewportImageProps) {
  const { Surface } = useWindowBindings();
  const { surface } = props;
  if (!Surface || !("slot" in surface) || typeof surface.slot !== "number")
    throw Error("Viewport has no matching surface binding");
  return <Surface slot={surface.slot} style={{ flex: 1 }} />;
}
