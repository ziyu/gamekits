import { createPressBehavior } from "@gamekits/ui-kit/behavior";
import type { ButtonProps } from "@gamekits/ui-kit/controls";
import { buttonNode } from "./dom-primitives";

export function updateButton(button: HTMLButtonElement, props: ButtonProps) {
  const press = createPressBehavior(props);
  press.ref(button);
  button.type = "button";
  button.textContent = props.label;
  button.disabled = press.disabled;
  button.setAttribute("aria-label", press.accessibilityLabel);
  button.onpointerdown = press.onPressDown;
  button.onclick = press.onPress;
  return button;
}
export function Button(props: ButtonProps) {
  if (props.renderRoot) return props.renderRoot(createPressBehavior(props));
  return updateButton(buttonNode(), props);
}
