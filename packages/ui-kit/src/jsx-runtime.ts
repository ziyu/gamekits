import type { Component, UiElement } from "./elements";
export type { JSX } from "./elements";

/** Automatic JSX for component hosts. Native compilers can lower TSX directly. */
export function jsx<P>(component: Component<P>, props: P): UiElement {
  return component(props);
}
export { jsx as jsxs };
export function Fragment(props: { children?: UiElement }): UiElement {
  return props.children;
}
