import type { ViewportSurface } from "@gamekits/ui-kit/contract";
import { Frames } from "@gamekits/nsh-profile/shader";
export function openShader(code: string, count: number) {
  const slot = Frames.open(code, count);
  const surface: ViewportSurface & { slot: number } = { kind: "viewport", slot };
  return {
    surface: surface as ViewportSurface,
    submit: (angle: number, flags: number) => Frames.submit(slot, angle, flags),
    dispose: () => Frames.close(slot)
  };
}
