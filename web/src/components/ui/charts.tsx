"use client";

import React from "react";

export interface AllocationSegment {
  label: string;
  value: number;
  color: string;
  formatted: string;
}

/**
 * Crisp horizontal proportional allocation bar (Assets vs Liabilities, Portfolio Mix, etc.).
 * Displays an honest empty track when all values are zero — never fabricates data.
 */
export function AllocationBar({
  segments,
  ariaLabel = "Financial allocation",
}: {
  segments: AllocationSegment[];
  ariaLabel?: string;
}) {
  const total = segments.reduce((acc, s) => acc + Math.max(0, s.value), 0);

  return (
    <div className="space-y-3">
      <div
        className="flex h-2.5 w-full overflow-hidden rounded-full"
        style={{ backgroundColor: "var(--surface-subtle)" }}
        role="img"
        aria-label={ariaLabel}
      >
        {total > 0 &&
          segments.map((seg) => {
            const pct = (Math.max(0, seg.value) / total) * 100;
            if (pct <= 0) return null;
            return (
              <div
                key={seg.label}
                style={{ width: `${pct}%`, backgroundColor: seg.color }}
                title={`${seg.label}: ${seg.formatted} (${pct.toFixed(1)}%)`}
              />
            );
          })}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {segments.map((seg) => {
          const pct = total > 0 ? (Math.max(0, seg.value) / total) * 100 : 0;
          return (
            <div key={seg.label} className="flex items-center gap-2 text-xs">
              <span
                className="h-2.5 w-2.5 rounded-sm shrink-0"
                style={{ backgroundColor: seg.color }}
                aria-hidden="true"
              />
              <span style={{ color: "var(--text-secondary)" }}>{seg.label}</span>
              <span className="font-mono-num font-medium" style={{ color: "var(--text)" }}>
                {seg.formatted}
              </span>
              {total > 0 && (
                <span className="font-mono-num" style={{ color: "var(--text-muted)" }}>
                  {pct.toFixed(0)}%
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Clean SVG bar chart comparing real period Income, Expenses, and Net Cash Flow.
 */
export function CashFlowBarChart({
  income,
  expenses,
  currency,
  periodLabel,
}: {
  income: number;
  expenses: number;
  currency: string;
  periodLabel: string;
}) {
  const net = income - expenses;
  const maxVal = Math.max(Math.abs(income), Math.abs(expenses), Math.abs(net), 1);
  const fmt = (n: number) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(n);

  const bars = [
    { label: "Inflows", value: income, color: "var(--pos-bar)" },
    { label: "Outflows", value: expenses, color: "var(--neg-bar)" },
    {
      label: "Net Cash Flow",
      value: net,
      color: net >= 0 ? "var(--accent)" : "var(--neg-bar)",
    },
  ];

  return (
    <div className="space-y-4" role="figure" aria-label={`Cash flow summary for ${periodLabel}`}>
      {bars.map((bar) => {
        const widthPct = Math.max(0, Math.min(100, (Math.abs(bar.value) / maxVal) * 100));
        return (
          <div key={bar.label} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="font-medium" style={{ color: "var(--text-secondary)" }}>
                {bar.label}
              </span>
              <span className="font-mono-num font-semibold" style={{ color: "var(--text)" }}>
                {fmt(bar.value)}
              </span>
            </div>
            <div
              className="h-3 w-full overflow-hidden rounded-md"
              style={{ backgroundColor: "var(--surface-subtle)" }}
            >
              <div
                className="h-full rounded-md transition-all"
                style={{ width: `${widthPct}%`, backgroundColor: bar.color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Accessible utilization meter for credit cards & budgets.
 */
export function UtilizationMeter({
  value,
  max,
  label,
}: {
  value: number;
  max: number;
  label: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const barColor =
    pct >= 90 ? "var(--neg-bar)" : pct >= 70 ? "var(--warn-bar)" : "var(--accent)";

  return (
    <div className="space-y-1">
      <div
        className="h-2 w-full overflow-hidden rounded-full"
        style={{ backgroundColor: "var(--surface-subtle)" }}
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="h-full rounded-full transition-all"
          style={{ width: `${pct}%`, backgroundColor: barColor }}
        />
      </div>
    </div>
  );
}

export interface MonthlyTrendPoint {
  month: string;
  income: string;
  expense: string;
  net_cash_flow: string;
}

/**
 * Grouped SVG bar chart comparing monthly income vs expenses with accessible
 * `<title>` tooltips and visually hidden `<table>` fallback.
 */
export function MonthlyTrendChart({
  points,
  currency,
}: {
  points: MonthlyTrendPoint[];
  currency: string;
}) {
  if (points.length === 0) {
    return (
      <p className="py-6 text-center text-xs" style={{ color: "var(--text-muted)" }}>
        Not enough monthly history yet. Record transactions to see income vs expense trends.
      </p>
    );
  }

  const fmt = (n: number) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(n);

  const values = points.flatMap((p) => [Number(p.income) || 0, Number(p.expense) || 0]);
  const maxVal = Math.max(...values, 1);

  const svgWidth = 560;
  const svgHeight = 180;
  const padLeft = 56;
  const padBottom = 28;
  const padTop = 12;
  const chartW = svgWidth - padLeft - 12;
  const chartH = svgHeight - padTop - padBottom;
  const groupW = chartW / points.length;
  const barW = Math.min(20, Math.max(8, groupW * 0.28));

  return (
    <div className="relative space-y-2 overflow-hidden">
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="h-44 w-full min-w-[300px]"
          role="img"
          aria-label="Monthly income versus expense trend"
        >
          {/* Top & baseline gridlines */}
          <line
            x1={padLeft}
            y1={padTop}
            x2={svgWidth - 8}
            y2={padTop}
            stroke="var(--border)"
            strokeDasharray="3 3"
          />
          <text
            x={padLeft - 6}
            y={padTop + 4}
            textAnchor="end"
            fontSize="10"
            fontFamily="var(--font-inter), sans-serif"
            style={{ fontVariantNumeric: "tabular-nums" }}
            fill="var(--text-muted)"
          >
            {fmt(maxVal)}
          </text>
          <line
            x1={padLeft}
            y1={padTop + chartH}
            x2={svgWidth - 8}
            y2={padTop + chartH}
            stroke="var(--border-strong)"
          />
          <text
            x={padLeft - 6}
            y={padTop + chartH + 4}
            textAnchor="end"
            fontSize="10"
            fontFamily="var(--font-inter), sans-serif"
            style={{ fontVariantNumeric: "tabular-nums" }}
            fill="var(--text-muted)"
          >
            0
          </text>

          {points.map((pt, idx) => {
            const inc = Math.max(0, Number(pt.income) || 0);
            const exp = Math.max(0, Number(pt.expense) || 0);
            const incH = (inc / maxVal) * chartH;
            const expH = (exp / maxVal) * chartH;
            const cx = padLeft + idx * groupW + groupW / 2;

            return (
              <g key={pt.month}>
                <rect
                  x={cx - barW - 2}
                  y={padTop + chartH - incH}
                  width={barW}
                  height={Math.max(incH, 0)}
                  rx={3}
                  fill="var(--pos-bar)"
                >
                  <title>{`${pt.month} Income: ${fmt(inc)}`}</title>
                </rect>
                <rect
                  x={cx + 2}
                  y={padTop + chartH - expH}
                  width={barW}
                  height={Math.max(expH, 0)}
                  rx={3}
                  fill="var(--neg-bar)"
                >
                  <title>{`${pt.month} Expense: ${fmt(exp)}`}</title>
                </rect>
                <text
                  x={cx}
                  y={svgHeight - 8}
                  textAnchor="middle"
                  fontSize="10"
                  fontFamily="var(--font-inter), sans-serif"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                  fill="var(--text-muted)"
                >
                  {pt.month.slice(-5)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="flex items-center justify-center gap-5 text-[11px]" style={{ color: "var(--text-muted)" }}>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: "var(--pos-bar)" }} />
          Income
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: "var(--neg-bar)" }} />
          Expense
        </span>
      </div>

      {/* Screen-reader data table fallback */}
      <table className="sr-only">
        <thead>
          <tr>
            <th>Month</th>
            <th>Income</th>
            <th>Expense</th>
            <th>Net Cash Flow</th>
          </tr>
        </thead>
        <tbody>
          {points.map((pt) => (
            <tr key={pt.month}>
              <td>{pt.month}</td>
              <td>{pt.income}</td>
              <td>{pt.expense}</td>
              <td>{pt.net_cash_flow}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface BreakdownItem {
  account_name: string;
  amount: string;
  percentage: string;
}

/**
 * Horizontal spending breakdown bars from real analytics `expense_breakdown`.
 */
export function BreakdownList({
  items,
  currency,
}: {
  items: BreakdownItem[];
  currency: string;
}) {
  if (items.length === 0) {
    return (
      <p className="py-4 text-center text-xs" style={{ color: "var(--text-muted)" }}>
        No categorized expenses in this period yet.
      </p>
    );
  }

  const fmt = (raw: string) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(raw) || 0);

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const pct = Math.max(0, Math.min(100, Number(item.percentage) || 0));
        return (
          <div key={item.account_name} className="space-y-1">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate font-medium" style={{ color: "var(--text)" }}>
                {item.account_name}
              </span>
              <span className="shrink-0 font-mono-num" style={{ color: "var(--text-secondary)" }}>
                {fmt(item.amount)}{" "}
                <span style={{ color: "var(--text-muted)" }}>({pct.toFixed(0)}%)</span>
              </span>
            </div>
            <div
              className="h-2 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: "var(--surface-subtle)" }}
            >
              <div
                className="h-full rounded-full"
                style={{ width: `${pct}%`, backgroundColor: "var(--accent)" }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
