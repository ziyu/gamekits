import type { ThemeTokens } from "./contract";

export const GAMEKITS_DARK_THEME: ThemeTokens = {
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
    accentForeground: "#8ed4ff",
    successBg: "rgba(57, 196, 132, 0.2)",
    warningBg: "rgba(229, 169, 60, 0.2)",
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
    lg: 16,
    xl: 22
  },
  controlHeight: { sm: 26, md: 32, lg: 40 },
  disabledOpacity: 0.45
};

export const GAMEKITS_LIGHT_THEME: ThemeTokens = {
  ...GAMEKITS_DARK_THEME,
  name: "gamekits-light",
  colors: {
    bgCanvas: "#f1f5fa",
    bgRail: "#e8eff7",
    bgSurface: "#ffffff",
    bgSurfaceRaised: "#f2f6fb",
    bgSurfaceActive: "#dce8f5",
    bgOverlay: "rgba(28, 45, 66, 0.38)",
    borderSubtle: "#d4dfed",
    borderStrong: "#91a7be",
    borderFocus: "#0064b5",
    textPrimary: "#162838",
    textSecondary: "#405773",
    textMuted: "#536980",
    accent: "#0066b8",
    accentMuted: "#d9edff",
    accentText: "#ffffff",
    accentForeground: "#005394",
    success: "#116344",
    successBg: "#d7f5e8",
    warning: "#805000",
    warningBg: "#fff0ca",
    danger: "#a52334",
    dangerBg: "#ffe3e7"
  }
};
