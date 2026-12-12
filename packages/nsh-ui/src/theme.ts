import { context } from "nsh";

export type NshThemeTokens = {
  readonly name: string;
  readonly colors: {
    readonly bgCanvas: string;
    readonly bgRail: string;
    readonly bgSurface: string;
    readonly bgSurfaceRaised: string;
    readonly bgSurfaceActive: string;
    readonly bgOverlay: string;
    readonly borderSubtle: string;
    readonly borderStrong: string;
    readonly borderFocus: string;
    readonly textPrimary: string;
    readonly textSecondary: string;
    readonly textMuted: string;
    readonly accent: string;
    readonly accentMuted: string;
    readonly accentText: string;
    readonly success: string;
    readonly warning: string;
    readonly danger: string;
    readonly dangerBg: string;
  };
  readonly radius: {
    readonly sm: number;
    readonly md: number;
    readonly lg: number;
    readonly pill: number;
  };
  readonly space: {
    readonly xs: number;
    readonly sm: number;
    readonly md: number;
    readonly lg: number;
  };
  readonly fontSize: {
    readonly xs: number;
    readonly sm: number;
    readonly md: number;
    readonly lg: number;
  };
};

export const GAMEKITS_DARK_THEME: NshThemeTokens = {
  name: "gamekits-dark",
  colors: {
    bgCanvas: "#0b1118",
    bgRail: "#0e1621",
    bgSurface: "#131e2c",
    bgSurfaceRaised: "#1a2839",
    bgSurfaceActive: "#22364d",
    bgOverlay: "rgba(9, 14, 21, 0.88)",
    borderSubtle: "rgba(148, 179, 214, 0.18)",
    borderStrong: "rgba(148, 179, 214, 0.34)",
    borderFocus: "#53b8f2",
    textPrimary: "#eef4fb",
    textSecondary: "#b2c5db",
    textMuted: "#7f96b0",
    accent: "#2d8fd5",
    accentMuted: "rgba(45, 143, 213, 0.22)",
    accentText: "#f6fbff",
    success: "#39c484",
    warning: "#e5a93c",
    danger: "#e05862",
    dangerBg: "rgba(224, 88, 98, 0.2)"
  },
  radius: {
    sm: 6,
    md: 10,
    lg: 14,
    pill: 999
  },
  space: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16
  },
  fontSize: {
    xs: 11,
    sm: 12,
    md: 14,
    lg: 16
  }
};

export const NshThemeContext = context<NshThemeTokens>(GAMEKITS_DARK_THEME);

export function useNshTheme(): NshThemeTokens {
  return NshThemeContext();
}
