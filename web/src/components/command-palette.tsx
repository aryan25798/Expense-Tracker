"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { MessageSquare, Search, X } from "lucide-react";
import { apiClient, type SearchResultGroup } from "@/lib/api-client";
import { formatMoney } from "@/lib/format";
import { usePreferences } from "@/lib/preferences";
import { ALL_NAV_ITEMS, type WorkspaceTab } from "./app-shell";
import { QUICK_ACTIONS, type QuickActionId } from "./quick-actions";

interface PaletteOption {
  id: string;
  section: string;
  label: string;
  subtitle?: string;
  amount?: string | null;
  currency?: string | null;
  shortcut?: string;
  onSelect: () => void;
}

const RECENT_SEARCH_KEY = "pfcc_recent_searches";
const MODULE_CHIPS = [
  { id: "", label: "All" },
  { id: "transactions", label: "Transactions" },
  { id: "accounts", label: "Accounts" },
  { id: "bills", label: "Bills" },
  { id: "goals", label: "Goals" },
  { id: "documents", label: "Documents" },
  { id: "investments", label: "Investments" },
];

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onAction,
  onAskCopilot,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (tab: WorkspaceTab, searchPrefill?: string) => void;
  onAction: (id: QuickActionId) => void;
  onAskCopilot: (prompt: string) => void;
}) {
  const { prefs } = usePreferences();
  const [query, setQuery] = useState("");
  const [remoteGroups, setRemoteGroups] = useState<SearchResultGroup[]>([]);
  const [searching, setSearching] = useState(false);
  const [moduleFilter, setModuleFilter] = useState("");
  const [minAmount, setMinAmount] = useState("");
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const reqCounterRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setRemoteGroups([]);
      setModuleFilter("");
      setMinAmount("");
      setActiveIndex(0);
      return;
    }
    try {
      const saved = JSON.parse(window.localStorage.getItem(RECENT_SEARCH_KEY) || "[]");
      if (Array.isArray(saved)) setRecentSearches(saved.slice(0, 6));
    } catch {
      setRecentSearches([]);
    }
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open]);

  function recordRecentSearch(term: string) {
    const clean = term.trim();
    if (clean.length < 2) return;
    const next = [clean, ...recentSearches.filter((t) => t !== clean)].slice(0, 6);
    setRecentSearches(next);
    try {
      window.localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }

  function clearRecentSearches() {
    setRecentSearches([]);
    try {
      window.localStorage.removeItem(RECENT_SEARCH_KEY);
    } catch {
      // Ignore
    }
  }

  // Debounced server-side global search with stale-response protection
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const hasFilter = Boolean(moduleFilter || minAmount.trim());
    if (trimmed.length < 2 && !hasFilter) {
      setRemoteGroups([]);
      setSearching(false);
      return;
    }
    const currentReq = ++reqCounterRef.current;
    setSearching(true);
    const timer = window.setTimeout(() => {
      apiClient
        .globalSearch(trimmed, 5, {
          module: moduleFilter || undefined,
          min_amount: minAmount.trim() || undefined,
        })
        .then((res) => {
          if (reqCounterRef.current === currentReq) {
            setRemoteGroups(res.data.groups);
            if (trimmed.length >= 2) recordRecentSearch(trimmed);
          }
        })
        .catch(() => {
          if (reqCounterRef.current === currentReq) {
            setRemoteGroups([]);
          }
        })
        .finally(() => {
          if (reqCounterRef.current === currentReq) {
            setSearching(false);
          }
        });
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, moduleFilter, minAmount, open]);

  const options = useMemo<PaletteOption[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteOption[] = [];

    for (const group of remoteGroups) {
      for (const item of group.items) {
        list.push({
          id: `srch-${group.type}-${item.id}`,
          section: group.label,
          label: item.title,
          subtitle: item.subtitle,
          amount: item.amount,
          currency: item.currency,
          onSelect: () => {
            onClose();
            onNavigate(
              item.target_tab as WorkspaceTab,
              item.target_tab === "transactions" ? item.title : undefined,
            );
          },
        });
      }
    }

    const matchingActions = QUICK_ACTIONS.filter(
      (a) =>
        !q ||
        a.label.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q),
    );
    for (const act of matchingActions.slice(0, q ? 6 : 5)) {
      list.push({
        id: `act-${act.id}`,
        section: "Actions",
        label: act.label,
        subtitle: act.description,
        shortcut: act.shortcut,
        onSelect: () => {
          onClose();
          onAction(act.id);
        },
      });
    }

    const matchingNav = ALL_NAV_ITEMS.filter(
      (n) =>
        !q ||
        n.label.toLowerCase().includes(q) ||
        n.group.toLowerCase().includes(q),
    );
    for (const nav of matchingNav.slice(0, q ? 6 : 5)) {
      list.push({
        id: `nav-${nav.id}`,
        section: "Navigate",
        label: nav.label,
        subtitle: nav.group,
        onSelect: () => {
          onClose();
          onNavigate(nav.id);
        },
      });
    }

    if (query.trim().length > 0) {
      const promptText = query.trim();
      list.push({
        id: "ask-copilot",
        section: "AI Copilot",
        label: `Ask Copilot: “${promptText}”`,
        subtitle: "Hand off this question to your multi-agent assistant",
        onSelect: () => {
          onClose();
          onAskCopilot(promptText);
        },
      });
    }

    return list;
  }, [query, remoteGroups, onAction, onAskCopilot, onClose, onNavigate]);

  useEffect(() => {
    setActiveIndex(0);
  }, [options.length, query]);

  if (!open) return null;

  const grouped = options.reduce<Record<string, Array<{ opt: PaletteOption; idx: number }>>>(
    (acc, opt, idx) => {
      if (!acc[opt.section]) acc[opt.section] = [];
      acc[opt.section]!.push({ opt, idx });
      return acc;
    },
    {},
  );

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (options.length ? (prev + 1) % options.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) =>
        options.length ? (prev - 1 + options.length) % options.length : 0,
      );
    } else if (e.key === "Enter" && options[activeIndex]) {
      e.preventDefault();
      options[activeIndex]!.onSelect();
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Global search and command palette"
      onKeyDown={handleKeyDown}
    >
      <div
        className="pfcc-backdrop fixed inset-0"
        style={{ backgroundColor: "var(--backdrop)" }}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="relative z-10 w-full max-w-xl overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border-strong)",
          boxShadow: "0 20px 48px rgba(0,0,0,0.22)",
        }}
      >
        <div
          className="flex items-center gap-2.5 border-b px-4 py-3"
          style={{ borderColor: "var(--border)" }}
        >
          <Search className="h-4 w-4 shrink-0" style={{ color: "var(--text-muted)" }} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-activedescendant={options[activeIndex]?.id}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search transactions, accounts, goals, or run a command…"
            className="w-full bg-transparent text-sm outline-none"
            style={{ color: "var(--text)" }}
          />
          {searching && (
            <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              Searching…
            </span>
          )}
          <button
            type="button"
            aria-label="Close palette"
            onClick={onClose}
            className="rounded p-1 cursor-pointer"
            style={{ color: "var(--text-muted)" }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Quick Module Filter Chips & Min Amount */}
        <div
          className="flex flex-wrap items-center gap-1.5 border-b px-4 py-2"
          style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-subtle)" }}
        >
          {MODULE_CHIPS.map((chip) => (
            <button
              key={chip.id || "all"}
              type="button"
              onClick={() => setModuleFilter(chip.id)}
              className="rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer"
              style={{
                backgroundColor: moduleFilter === chip.id ? "var(--accent)" : "var(--surface)",
                color: moduleFilter === chip.id ? "var(--accent-fg)" : "var(--text-secondary)",
              }}
            >
              {chip.label}
            </button>
          ))}
          <input
            type="text"
            inputMode="decimal"
            value={minAmount}
            onChange={(e) => setMinAmount(e.target.value)}
            placeholder="Min ₹"
            aria-label="Minimum amount filter"
            className="ml-auto h-6 w-20 rounded border px-2 font-mono-num text-[11px]"
            style={{
              backgroundColor: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--text)",
            }}
          />
        </div>

        {/* Recent Searches */}
        {!query.trim() && recentSearches.length > 0 && (
          <div className="border-b px-4 py-2" style={{ borderColor: "var(--border)" }}>
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
              <span>Recent searches</span>
              <button
                type="button"
                onClick={clearRecentSearches}
                className="font-medium normal-case underline cursor-pointer"
              >
                Clear
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {recentSearches.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => setQuery(term)}
                  className="rounded-md border px-2 py-0.5 text-xs cursor-pointer"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border)",
                    color: "var(--text-secondary)",
                  }}
                >
                  {term}
                </button>
              ))}
            </div>
          </div>
        )}

        <div
          id="command-palette-listbox"
          role="listbox"
          className="max-h-[55vh] overflow-y-auto overscroll-contain py-2"
        >
          {Object.entries(grouped).map(([section, entries]) => (
            <div key={section} className="mb-2">
              <p
                className="px-4 py-1 text-[11px] font-medium"
                style={{ color: "var(--text-muted)" }}
              >
                {section}
              </p>
              {entries.map(({ opt, idx }) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={opt.id}
                    id={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={opt.onSelect}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm cursor-pointer"
                    style={{
                      backgroundColor: isActive ? "var(--accent-soft)" : "transparent",
                      color: isActive ? "var(--accent)" : "var(--text)",
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {opt.id === "ask-copilot" && (
                        <MessageSquare className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                      )}
                      <div className="min-w-0">
                        <p className="truncate font-medium">{opt.label}</p>
                        {opt.subtitle && (
                          <p className="truncate text-xs" style={{ color: "var(--text-muted)" }}>
                            {opt.subtitle}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0">
                      {opt.amount && opt.currency ? (
                        <span className="font-mono-num text-xs font-medium">
                          {formatMoney(opt.amount, opt.currency, prefs.number_locale)}
                        </span>
                      ) : opt.shortcut ? (
                        <kbd
                          className="rounded border px-1.5 py-0.5 font-mono-num text-[10px]"
                          style={{
                            backgroundColor: "var(--surface-subtle)",
                            borderColor: "var(--border)",
                            color: "var(--text-muted)",
                          }}
                        >
                          {opt.shortcut}
                        </kbd>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-[11px]"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderColor: "var(--border)",
            color: "var(--text-muted)",
          }}
        >
          <span>↑↓ Navigate · Enter Select · Esc Close</span>
          <span>Shortcuts: E expense · I income · T transfer · ? help</span>
        </div>
      </div>
    </div>
  );
}
