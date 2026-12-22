import type { Component, UiElement } from "./elements";
export type { JSX } from "./elements";

/** Automatic JSX for component hosts. Native compilers can lower TSX directly. */
export function jsx<P extends object>(component: Component<P>, props: P, key?: unknown): UiElement {
  if (key === undefined) return component(props);
  // Automatic JSX passes key separately, including the selector on Each. Keep prop getters live.
  const keyed = Object.defineProperties({}, Object.getOwnPropertyDescriptors(props));
  return component(Object.defineProperty(keyed, "key", { value: key, enumerable: true }) as P);
}
export { jsx as jsxs };
export function Fragment(props: { children?: UiElement }): UiElement {
  return props.children;
}
