import type { UiRuntime } from "@gamekits/ui-core";
import type {
  AppSession,
  AppSessionsProps as Sessions,
  SessionViewProps as Session,
  ViewportSurface,
  ViewportSession
} from "./contract";
import type { UiElement, Component, Signal, StyleProp, ViewStyle } from "./elements";
export type AppSessionsProps = Sessions<UiElement>;
export type SessionViewProps<T extends AppSession> = Session<T, UiElement>;
export type ViewportImageProps = { surface: ViewportSurface };
export interface GameViewportProps {
  session: ViewportSession;
  label: string;
  captureKeys: readonly string[];
  interactive?: boolean;
  uiRuntime?: UiRuntime;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  children?: UiElement;
}
export declare const AppSessions: Component<AppSessionsProps>,
  GameViewport: Component<GameViewportProps>,
  ViewportImage: Component<ViewportImageProps>;
export declare function SessionView<T extends AppSession>(props: SessionViewProps<T>): UiElement;
export declare function useAppSession<T extends AppSession>(
  open: () => T | Promise<T>,
  draw?: (session: T) => void
): { current: Signal<T | undefined>; error: Signal<string>; ready(): boolean };
