import type { RenderObjectProps } from "./object";
import type { RenderTransform } from "./transform";

export const RENDER_TARGET_STATE_COMMAND = "target.state" as const;

export type RenderTargetState = {
  transform?: RenderTransform;
  visible?: boolean;
  alpha?: number;
  layer?: string;
  props?: RenderObjectProps;
};

export type RenderCommand<TArgs extends RenderObjectProps = RenderObjectProps> = {
  type: string;
  target?: string | string[];
  args?: TArgs;
};
