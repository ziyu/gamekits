import type { UiElement } from "./elements";
import type { PressBinding } from "./behavior";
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

/** Accept controlled literals, reactive properties or a stable accessor. */
export type UiValue<T> = T | (() => T);
export type ControlSize = "sm" | "md" | "lg";
export type StatusTone = "info" | "success" | "warning" | "error";
export type ThemeTokens = {
  readonly name: string;
  readonly colors: Readonly<
    Record<
      | "bgCanvas"
      | "bgRail"
      | "bgSurface"
      | "bgSurfaceRaised"
      | "bgSurfaceActive"
      | "bgOverlay"
      | "borderSubtle"
      | "borderStrong"
      | "borderFocus"
      | "textPrimary"
      | "textSecondary"
      | "textMuted"
      | "accent"
      | "accentMuted"
      | "accentText"
      | "accentForeground"
      | "success"
      | "successBg"
      | "warning"
      | "warningBg"
      | "danger"
      | "dangerBg",
      string
    >
  >;
  readonly radius: Readonly<Record<ControlSize | "pill", number>>;
  readonly space: Readonly<Record<ControlSize | "xs", number>>;
  readonly fontSize: Readonly<Record<ControlSize | "xs" | "xl", number>>;
  readonly controlHeight: Readonly<Record<ControlSize, number>>;
  readonly disabledOpacity: number;
};

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonProps<Element, Style> = {
  /** The accessible name when children replace the default caption. */
  label: string;
  children?: Element;
  onPress: () => void;
  renderRoot?: (binding: PressBinding) => Element;
  variant?: ButtonVariant;
  size?: ControlSize;
  active?: UiValue<boolean>;
  disabled?: UiValue<boolean>;
  loading?: UiValue<boolean>;
  icon?: Element;
  block?: boolean;
  fullWidth?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  style?: Style;
};

export type Choice<T extends string = string> = {
  readonly id: T;
  readonly label: string;
  readonly disabled?: boolean;
};
export type SelectProps<T extends string, Element, Style> = {
  label: string;
  items: readonly Choice<T>[];
  value: UiValue<T | null>;
  onChange: (id: T) => void;
  renderItem?: (item: Choice<T>) => Element;
  trigger?: Element;
  disabled?: UiValue<boolean>;
  placeholder?: string;
  emptyText?: string;
  testID?: string;
  style?: Style;
};
export type ComboBoxProps<T extends string, Element, Style> = Omit<
  SelectProps<T, Element, Style>,
  "trigger"
> & {
  onQueryChange?: (query: string) => void;
};

export type ModalProps<Element, Style> = {
  open: UiValue<boolean>;
  title: string;
  onClose: () => void;
  renderHeader?: (close: () => void) => Element;
  testID?: string;
  uiRuntime?: UiRuntime;
  children?: Element;
  style?: Style;
  size?: ControlSize | number;
  closeOnEscape?: boolean;
  closeOnBackdropPress?: boolean;
};

export type MenuEntry =
  | (Choice & { shortcut?: string; danger?: boolean })
  | { separator: true; id: string };
export type TreeNode = Choice & { readonly children?: readonly TreeNode[] };
export type ToastMessage = { message: string; tone?: StatusTone; durationMs?: number };
export type TableColumn<Row, Element = UiElement> = {
  id: string;
  label: string;
  value: (row: Row) => string | number;
  /** Read the current row even when the same key receives new data. Sorting uses value. */
  renderCell?: (row: () => Row) => Element;
  align?: "left" | "center" | "right";
  width?: number;
  sortable?: boolean;
};
export type TableProps<Row, Element> = {
  label: string;
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  columns: readonly TableColumn<Row, Element>[];
  selected?: UiValue<string | null>;
  onSelect?: (row: Row) => void;
  disabled?: (row: Row) => boolean;
  zebra?: boolean;
  emptyText?: string;
  renderRow?: (row: () => Row, selected: () => boolean) => Element;
  renderEmpty?: () => Element;
  testID?: string;
};
