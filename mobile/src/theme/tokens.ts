/**
 * Meridian Mobile Design Tokens — Warm Obsidian & Muted Sage (matches web dark theme).
 * Uses tabular numerals for all financial balances, amounts, and counts.
 */
export const colors = {
  bg: "#101110",
  surface: "#171918",
  surfaceSubtle: "#1f2220",
  border: "#2c302d",
  borderStrong: "#3b403c",

  text: "#f4f3ef",
  textSecondary: "#b9bdb8",
  textMuted: "#8c918b",

  accent: "#34d399",
  accentFg: "#0a140f",
  accentSoft: "#10261c",

  positiveText: "#6ee7b7",
  negativeText: "#fca5a5",
  warningText: "#fcd34d",
} as const;

export const radii = {
  sm: 6,
  md: 8,
  lg: 12,
  xl: 16,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
} as const;
