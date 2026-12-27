import React from "react";

export type BrandTone = "light" | "dark" | "navy" | "mono";

/**
 * Original Meridian geometric vector mark.
 * Balanced ascending wealth pillars crossed by a rising meridian arc and apex node.
 */
export function BrandMark({
  size = 28,
  tone = "navy",
  className = "",
}: {
  size?: number;
  tone?: BrandTone;
  className?: string;
}) {
  const bg =
    tone === "light"
      ? "#0b1f3a"
      : tone === "dark" || tone === "navy"
        ? "#1e3a5f"
        : "currentColor";
  const fg = tone === "mono" ? "#ffffff" : "#f8fafc";
  const accent = tone === "mono" ? "#e2e8f0" : "#38bdf8";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect width="32" height="32" rx="8" fill={bg} />
      {/* Subtle architectural base rule */}
      <line x1="7" y1="24" x2="25" y2="24" stroke={fg} strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.35" />
      {/* Ascending wealth pillars */}
      <rect x="8.5" y="16" width="3.5" height="7" rx="1" fill={fg} fillOpacity="0.72" />
      <rect x="14.25" y="12.5" width="3.5" height="10.5" rx="1" fill={fg} fillOpacity="0.88" />
      <rect x="20" y="9" width="3.5" height="14" rx="1" fill={fg} />
      {/* Rising meridian trajectory arc */}
      <path
        d="M7.5 14.5C11.5 11.2 16.5 9.2 22.8 7.5"
        stroke={accent}
        strokeWidth="2"
        strokeLinecap="round"
      />
      {/* Precision apex node */}
      <circle cx="23.5" cy="7.2" r="2.1" fill={accent} />
    </svg>
  );
}

export function BrandLogo({
  variant = "primary",
  tone = "light",
  subtitle = "Private Wealth",
  className = "",
}: {
  variant?: "primary" | "compact" | "monochrome";
  tone?: BrandTone;
  subtitle?: string | null;
  className?: string;
}) {
  const markTone: BrandTone = variant === "monochrome" ? "mono" : tone;
  const wordmarkColor =
    tone === "navy" || tone === "dark" ? "#f8fafc" : "#0f172a";
  const subColor =
    tone === "navy" || tone === "dark" ? "rgba(226,232,240,0.68)" : "#64748b";

  if (variant === "compact") {
    return <BrandMark size={28} tone={markTone} className={className} />;
  }

  return (
    <div className={`inline-flex items-center gap-2.5 ${className}`}>
      <BrandMark size={30} tone={markTone} />
      <div className="leading-tight">
        <p
          className="text-sm font-semibold tracking-[-0.02em]"
          style={{ color: wordmarkColor }}
        >
          Meridian
        </p>
        {subtitle && (
          <p className="text-[11px] font-medium" style={{ color: subColor }}>
            {subtitle}
          </p>
        )}
      </div>
    </div>
  );
}
