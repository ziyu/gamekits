import type { StatusTone, ThemeTokens, UiValue } from "@gamekits/ui-kit/contract";
import type { BadgeTone } from "./primitives";

export function readValue<T>(value: UiValue<T>): T {
  return typeof value === "function" ? (value as () => T)() : value;
}

export function toneColors(theme: ThemeTokens, tone: StatusTone | BadgeTone) {
  const c = theme.colors;
  switch (tone) {
    case "info":
    case "accent":
      return { color: c.accentForeground, backgroundColor: c.accentMuted };
    case "success":
      return { color: c.success, backgroundColor: c.successBg };
    case "warning":
      return { color: c.warning, backgroundColor: c.warningBg };
    case "error":
    case "danger":
      return { color: c.danger, backgroundColor: c.dangerBg };
    case "neutral":
      return { color: c.textSecondary, backgroundColor: c.bgSurfaceRaised };
  }
}

export function clampStep(value: number, min: number, max: number, step: number) {
  const snapped = min + Math.round((value - min) / step) * step;
  return Math.min(max, Math.max(min, Number(snapped.toPrecision(12))));
}
