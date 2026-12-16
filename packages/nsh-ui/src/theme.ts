import { context } from "nsh";
import { GAMEKITS_DARK_THEME } from "@gamekits/ui-kit/theme";
import type { ThemeTokens } from "@gamekits/ui-kit/contract";

export type NshThemeTokens = ThemeTokens;

export const NshThemeContext = context<NshThemeTokens>(GAMEKITS_DARK_THEME);

export function useNshTheme(): NshThemeTokens {
  return NshThemeContext();
}
