import React from "react";
import type { LucideIcon } from "lucide-react";

/**
 * Centralized Lucide icon design tokens for Meridian.
 * Enforces one consistent outline stroke weight (1.75) and optical size scale.
 */
export const ICON_STROKE = 1.75;

export const ICON_SIZES = {
  xs: 14,
  sm: 16,
  md: 18,
  lg: 20,
} as const;

export type IconSize = keyof typeof ICON_SIZES;

export function AppIcon({
  icon: Icon,
  size = "sm",
  className = "",
  style,
}: {
  icon: LucideIcon;
  size?: IconSize;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <Icon
      size={ICON_SIZES[size]}
      strokeWidth={ICON_STROKE}
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      style={style}
    />
  );
}
