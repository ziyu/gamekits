import { createPressBehavior } from "@gamekits/ui-kit/behavior";
import type { ButtonProps } from "@gamekits/ui-kit/controls";

export function Button(props: ButtonProps) {
  const press = createPressBehavior(props);
  if (props.renderRoot) return props.renderRoot(press);
  const button = document.createElement("button");
  press.ref(button);
  button.type = "button";
  button.textContent = props.label;
  button.disabled = press.disabled;
  button.setAttribute("aria-label", press.accessibilityLabel);
  button.onpointerdown = press.onPressDown;
  button.onclick = press.onPress;
  return button;
}
