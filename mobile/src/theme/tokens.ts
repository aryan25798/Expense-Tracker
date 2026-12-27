/**
 * Meridian Mobile Design Tokens — Institutional Navy, Cobalt Blue & Neutral Slate.
 * Dedicated light & dark themes matching the web design system.
 */
export interface ThemeColors {
  bg: string;
  surface: string;
  surfaceSubtle: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  navy: string;
  navySurface: string;
  navyText: string;
  navyMuted: string;
  accent: string;
  accentFg: string;
  accentSoft: string;
  positiveBg: string;
  positiveText: string;
  negativeBg: string;
  negativeText: string;
  warningBg: string;
  warningText: string;
}

export const lightColors: ThemeColors = {
  bg: "#f8fafc",
  surface: "#ffffff",
  surfaceSubtle: "#f1f5f9",
  border: "#e2e8f0",
  borderStrong: "#cbd5e1",
  text: "#0f172a",
  textSecondary: "#475569",
  textMuted: "#64748b",
  navy: "#0b1f3a",
  navySurface: "#12294a",
  navyText: "#f8fafc",
  navyMuted: "#94a3b8",
  accent: "#1d4ed8",
  accentFg: "#ffffff",
  accentSoft: "#eff6ff",
  positiveBg: "#ecfdf5",
  positiveText: "#047857",
  negativeBg: "#fef2f2",
  negativeText: "#b91c1c",
  warningBg: "#fffbeb",
  warningText: "#b45309",
};

export const darkColors: ThemeColors = {
  bg: "#080d18",
  surface: "#0f172a",
  surfaceSubtle: "#172238",
  border: "#1e2d47",
  borderStrong: "#2d4163",
  text: "#f8fafc",
  textSecondary: "#cbd5e1",
  textMuted: "#8fa1bc",
  navy: "#060a13",
  navySurface: "#0f172a",
  navyText: "#f8fafc",
  navyMuted: "#8fa1bc",
  accent: "#3b82f6",
  accentFg: "#ffffff",
  accentSoft: "rgba(59, 130, 246, 0.16)",
  positiveBg: "rgba(16, 185, 129, 0.14)",
  positiveText: "#6ee7b7",
  negativeBg: "rgba(239, 68, 68, 0.14)",
  negativeText: "#fca5a5",
  warningBg: "rgba(245, 158, 11, 0.14)",
  warningText: "#fcd34d",
};

export function getThemeColors(scheme: "light" | "dark" | null | undefined): ThemeColors {
  return scheme === "dark" ? darkColors : lightColors;
}

export const radii = {
  sm: 6,
  md: 8,
  lg: 12,
  xl: 16,
  pill: 999,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
} as const;
