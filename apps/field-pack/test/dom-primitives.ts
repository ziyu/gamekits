import type { UiElement } from "@gamekits/ui-kit";

// The DOM fixture implements only the conditional and keyed list used by PackActions.
let rendering: { buttons: Map<unknown, HTMLButtonElement>; key: unknown } | undefined;
export function renderButtons(buttons: Map<unknown, HTMLButtonElement>, render: () => UiElement) {
  const parent = rendering;
  rendering = { buttons, key: undefined };
  try {
    return render();
  } finally {
    rendering = parent;
  }
}
export function buttonNode() {
  if (!rendering) return document.createElement("button");
  const { buttons, key } = rendering;
  const existing = buttons.get(key);
  if (existing) return existing;
  const node = document.createElement("button");
  buttons.set(key, node);
  return node;
}
export function Each<T>(props: {
  of: readonly T[];
  key(item: T, index: number): unknown;
  children(item: () => T, index: () => number): UiElement;
}) {
  return props.of.map((item, index) => {
    if (rendering) rendering.key = props.key(item, index);
    return props.children(
      () => item,
      () => index
    );
  });
}
export function If(props: { when: boolean; children?: UiElement }) {
  if (!props.when) return null;
  return typeof props.children === "function" ? props.children() : props.children;
}
