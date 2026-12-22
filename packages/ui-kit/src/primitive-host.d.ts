import type {
  Accessor,
  CanvasProps,
  Component,
  DialogProps,
  ImageProps,
  InputProps,
  ScrollProps,
  Signal,
  TextProps,
  UiElement,
  ViewProps
} from "./elements";
export declare const View: Component<ViewProps>,
  Text: Component<TextProps>,
  Image: Component<ImageProps>,
  Scroll: Component<ScrollProps>,
  Canvas: Component<CanvasProps>,
  Input: Component<InputProps>,
  Dialog: Component<DialogProps>;
export declare function signal<T>(initial: T): Signal<T>;
export declare function computed<T>(read: Accessor<T>): Accessor<T>;
export declare function effect(run: () => void | (() => void)): void;
export declare function cleanup(dispose: () => void): void;
export declare const keymap: {
  bind(
    keys: Record<string, () => void>,
    options?: { forFocus?: boolean; when?: "notEditing"; overFocused?: boolean }
  ): () => void;
};
export declare function If<T>(props: {
  when: T;
  else?: UiElement;
  children?: UiElement | ((value: Accessor<NonNullable<T>>) => UiElement);
}): UiElement;
export declare function Each<T>(props: {
  of: readonly T[];
  key?: ((item: T, index: number) => unknown) | "index";
  children: (item: Accessor<T>, index: Accessor<number>) => UiElement;
}): UiElement;
