import type { AppHost } from "@gamekits/app-host";
import type { DevToolsRuntime } from "@gamekits/devtools";
import type { InputSourceAdapter } from "@gamekits/input-core";
import type { UiRuntime } from "@gamekits/ui-core";

export type AppSession = {
  host: AppHost;
  beforeTick?(deltaMs: number): void;
  advance?(deltaMs: number, elapsedMs: number): { deltaMs: number; elapsedMs: number } | undefined;
  afterTick?(deltaMs: number): void;
  release?: (() => void | Promise<void>) | undefined;
};

export type ViewportRendererStatus =
  | { state: "ready"; backend: string; format?: string }
  | { state: "unavailable"; backend: "none"; reason: string };

export interface ViewportSurface {
  readonly kind: "viewport";
  subscribeStatus?(listener: (status: ViewportRendererStatus) => void): () => void;
}

export interface ViewportSession {
  readonly surface: ViewportSurface;
  focus(scope: "none" | "game"): void;
  key(key: string, down: boolean): void;
  pick(x: number, y: number): void;
  resize?(width: number, height: number): void;
  readonly input?: InputSourceAdapter;
  readonly logicalSize?: { width: number; height: number };
  onStatus?(status: ViewportRendererStatus): void;
}

export type DevToolsOverlayProps = { runtime: DevToolsRuntime; uiRuntime: UiRuntime };
export type AppSessionsProps<Element> = { uiRuntime?: UiRuntime; children?: Element };
export type SessionViewProps<T extends AppSession, Element> = {
  open: () => T | Promise<T>;
  render: (session: T) => Element;
};
