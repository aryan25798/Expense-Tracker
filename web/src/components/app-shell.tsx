"use client";

import React, { useEffect, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Bell,
  ChevronDown,
  CreditCard,
  FileText,
  FolderOpen,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  MoreHorizontal,
  PieChart,
  Plus,
  Receipt,
  Repeat,
  Scale,
  Search,
  Settings2,
  Shield,
  Target,
  Trash2,
  TrendingUp,
  Wallet,
  Workflow,
  X,
} from "lucide-react";
import type { UserResponse } from "@/lib/api-client";
import type { RealtimeSyncStatus } from "@/lib/realtime";
import { ThemeToggle } from "./theme-toggle";
import { BrandLogo } from "./ui/brand-logo";

export type WorkspaceTab =
  | "overview"
  | "analytics"
  | "transactions"
  | "accounts"
  | "cards"
  | "bills"
  | "subscriptions"
  | "budgets"
  | "net_worth"
  | "investments"
  | "loans"
  | "goals"
  | "insurance"
  | "tax"
  | "assistant"
  | "documents"
  | "automation"
  | "settings"
  | "trash"
  | "system";

interface NavItem {
  id: WorkspaceTab;
  label: string;
  subtitle: string;
  group: string;
  icon: ReactNode;
}

interface NavGroup {
  heading: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    heading: "Overview",
    items: [
      {
        id: "overview",
        label: "Dashboard",
        subtitle: "Net worth, cash flow, obligations, and activity",
        group: "Overview",
        icon: <LayoutDashboard className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "analytics",
        label: "Analytics & Alerts",
        subtitle: "Cash flow trends, savings rate, and reminders",
        group: "Overview",
        icon: <BarChart3 className="h-4 w-4" strokeWidth={1.75} />,
      },
    ],
  },
  {
    heading: "Money",
    items: [
      {
        id: "transactions",
        label: "Transactions",
        subtitle: "Search, filter, inspect, and reverse entries",
        group: "Money",
        icon: <ArrowLeftRight className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "accounts",
        label: "Accounts",
        subtitle: "Asset, liability, equity, income, and expense ledgers",
        group: "Money",
        icon: <Wallet className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "cards",
        label: "Credit Cards",
        subtitle: "Limits, utilization, billing cycles, and statements",
        group: "Money",
        icon: <CreditCard className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "bills",
        label: "Bills & EMIs",
        subtitle: "Upcoming obligations and recurring payments",
        group: "Money",
        icon: <Receipt className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "subscriptions",
        label: "Subscriptions",
        subtitle: "Renewals, billing frequency, and price changes",
        group: "Money",
        icon: <Repeat className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "budgets",
        label: "Budgets",
        subtitle: "Spending limits tracked against live ledger data",
        group: "Money",
        icon: <PieChart className="h-4 w-4" strokeWidth={1.75} />,
      },
    ],
  },
  {
    heading: "Wealth & Planning",
    items: [
      {
        id: "net_worth",
        label: "Net Worth",
        subtitle: "Consolidated asset, investment, and liability breakdown",
        group: "Wealth & Planning",
        icon: <Scale className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "investments",
        label: "Investments",
        subtitle: "Holdings, cost basis, gains, and allocation",
        group: "Wealth & Planning",
        icon: <TrendingUp className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "loans",
        label: "Loans",
        subtitle: "Balances, interest rates, and amortization schedules",
        group: "Wealth & Planning",
        icon: <Landmark className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "goals",
        label: "Goals",
        subtitle: "Savings targets and linked account progress",
        group: "Wealth & Planning",
        icon: <Target className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "insurance",
        label: "Insurance",
        subtitle: "Policies, coverage, premiums, and renewals",
        group: "Wealth & Planning",
        icon: <Shield className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "tax",
        label: "Tax (FY)",
        subtitle: "Indian financial-year deductions and records",
        group: "Wealth & Planning",
        icon: <FileText className="h-4 w-4" strokeWidth={1.75} />,
      },
    ],
  },
  {
    heading: "Intelligence",
    items: [
      {
        id: "assistant",
        label: "AI Copilot",
        subtitle: "Streaming multi-agent financial assistant",
        group: "Intelligence",
        icon: <MessageSquare className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "documents",
        label: "Documents",
        subtitle: "Statement upload, scan, review, and import",
        group: "Intelligence",
        icon: <FolderOpen className="h-4 w-4" strokeWidth={1.75} />,
      },
      {
        id: "automation",
        label: "Automation",
        subtitle: "Scheduled workflows, approvals, and MCP tools",
        group: "Intelligence",
        icon: <Workflow className="h-4 w-4" strokeWidth={1.75} />,
      },
    ],
  },
];

export const FOOTER_ITEMS: NavItem[] = [
  {
    id: "settings",
    label: "Settings",
    subtitle: "Display preferences, notifications, and AI provider keys",
    group: "System",
    icon: <Settings2 className="h-4 w-4" strokeWidth={1.75} />,
  },
  {
    id: "trash",
    label: "Trash",
    subtitle: "Recently deleted records (30-day recovery vault)",
    group: "System",
    icon: <Trash2 className="h-4 w-4" strokeWidth={1.75} />,
  },
  {
    id: "system",
    label: "System Status",
    subtitle: "Live database, Redis cache, sync, and service health",
    group: "System",
    icon: <Activity className="h-4 w-4" strokeWidth={1.75} />,
  },
];

export const ALL_NAV_ITEMS: NavItem[] = [
  ...NAV_GROUPS.flatMap((g) => g.items),
  ...FOOTER_ITEMS,
];

export type FreshnessPillState =
  | "synced"
  | "live"
  | "cached"
  | "pending"
  | "failed"
  | "offline";

interface AppShellProps {
  user: UserResponse;
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenPalette: () => void;
  onOpenQuickActions: () => void;
  onOpenNotifications: () => void;
  unreadNotifications: number;
  onSignOut: () => void;
  realtimeStatus: RealtimeSyncStatus;
  isOnline: boolean;
  dataSource: "live" | "cache";
  pendingCount: number;
  failedCount: number;
  children: ReactNode;
}

export function AppShell({
  user,
  activeTab,
  onSelectTab,
  onOpenPalette,
  onOpenQuickActions,
  onOpenNotifications,
  unreadNotifications,
  onSignOut,
  realtimeStatus,
  isOnline,
  dataSource,
  pendingCount,
  failedCount,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const currentItem = ALL_NAV_ITEMS.find((item) => item.id === activeTab) ?? ALL_NAV_ITEMS[0]!;

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileMenuOpen]);

  function selectAndClose(tab: WorkspaceTab) {
    onSelectTab(tab);
    setMobileMenuOpen(false);
  }

  let pillState: FreshnessPillState = "live";
  if (!isOnline) pillState = "offline";
  else if (failedCount > 0) pillState = "failed";
  else if (pendingCount > 0) pillState = "pending";
  else if (dataSource === "cache") pillState = "cached";
  else if (realtimeStatus === "connected") pillState = "synced";

  const pillMap: Record<
    FreshnessPillState,
    { label: string; dot: string; bg: string; fg: string }
  > = {
    synced: { label: "Synced", dot: "var(--pos-bar)", bg: "var(--pos-bg)", fg: "var(--pos-text)" },
    live: { label: "Live", dot: "var(--pos-bar)", bg: "var(--surface-subtle)", fg: "var(--text-secondary)" },
    cached: { label: "Cached", dot: "var(--warn-bar)", bg: "var(--warn-bg)", fg: "var(--warn-text)" },
    pending: {
      label: `${pendingCount} pending sync`,
      dot: "var(--warn-bar)",
      bg: "var(--warn-bg)",
      fg: "var(--warn-text)",
    },
    failed: {
      label: `${failedCount} failed`,
      dot: "var(--neg-bar)",
      bg: "var(--neg-bg)",
      fg: "var(--neg-text)",
    },
    offline: { label: "Offline", dot: "var(--neg-bar)", bg: "var(--neg-bg)", fg: "var(--neg-text)" },
  };
  const pill = pillMap[pillState];

  const renderNavButton = (item: NavItem) => {
    const isActive = item.id === activeTab;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => selectAndClose(item.id)}
        aria-current={isActive ? "page" : undefined}
        className="relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors cursor-pointer"
        style={{
          backgroundColor: isActive ? "var(--nav-active-bg)" : "transparent",
          color: isActive ? "var(--nav-active-text)" : "var(--nav-text-muted)",
          fontWeight: isActive ? 600 : 500,
        }}
      >
        {isActive && (
          <span
            className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full"
            style={{ backgroundColor: "var(--nav-active-indicator)" }}
            aria-hidden="true"
          />
        )}
        <span className="shrink-0" style={{ color: isActive ? "var(--nav-active-indicator)" : undefined }}>
          {item.icon}
        </span>
        <span className="truncate">{item.label}</span>
      </button>
    );
  };

  const sidebarContent = (
    <div className="flex h-full flex-col" style={{ backgroundColor: "var(--nav-bg)", color: "var(--nav-text)" }}>
      {/* Brand Header */}
      <div
        className="flex h-14 shrink-0 items-center justify-between border-b px-4"
        style={{ borderColor: "var(--nav-border)" }}
      >
        <BrandLogo variant="primary" tone="navy" subtitle="Command Center" />
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="rounded-md p-1.5 lg:hidden cursor-pointer"
          style={{ color: "var(--nav-text-muted)" }}
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Grouped Navigation */}
      <nav aria-label="Primary navigation" className="navy-nav-scroll flex-1 space-y-4 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.heading} className="space-y-0.5">
            <p
              className="px-2.5 pb-1 text-[11px] font-medium"
              style={{ color: "rgba(148, 163, 184, 0.7)" }}
            >
              {group.heading}
            </p>
            {group.items.map(renderNavButton)}
          </div>
        ))}
      </nav>

      {/* Footer: Settings, Status, User, Theme, Sign out */}
      <div
        className="shrink-0 space-y-2 border-t px-3 py-3"
        style={{ borderColor: "var(--nav-border)" }}
      >
        <div className="space-y-0.5">{FOOTER_ITEMS.map(renderNavButton)}</div>
        <div
          className="flex items-center justify-between gap-2 border-t px-2 pt-3"
          style={{ borderColor: "var(--nav-border)" }}
        >
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold" style={{ color: "var(--nav-text)" }}>
              {user.display_name}
            </p>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px]" style={{ color: "var(--nav-text-muted)" }}>
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: pill.dot }}
                aria-hidden="true"
              />
              <span className="truncate">{pill.label}</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <ThemeToggle compact />
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              title="Sign out"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer"
              style={{
                backgroundColor: "var(--nav-surface)",
                borderColor: "var(--nav-border)",
                color: "var(--nav-text-muted)",
              }}
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--bg)" }}>
      {/* Desktop Fixed Deep-Navy Sidebar (>= 1024px) */}
      <aside
        className="fixed inset-y-0 left-0 z-30 hidden w-[248px] border-r lg:block"
        style={{ backgroundColor: "var(--nav-bg)", borderColor: "var(--nav-border)" }}
      >
        {sidebarContent}
      </aside>

      {/* Mobile / Tablet Navigation Drawer (< 1024px) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div
            className="pfcc-backdrop fixed inset-0"
            style={{ backgroundColor: "var(--backdrop)" }}
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            className="relative z-10 h-full w-[272px] max-w-[82vw] border-r"
            style={{ backgroundColor: "var(--nav-bg)", borderColor: "var(--nav-border)" }}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-screen flex-col lg:pl-[248px]">
        {/* Sticky Top Header */}
        <header
          className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3 sm:gap-3 sm:px-6"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border lg:hidden cursor-pointer"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--text)",
              }}
            >
              <Menu className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <div className="min-w-0">
              <p
                className="hidden text-[11px] font-medium sm:block"
                style={{ color: "var(--text-muted)" }}
              >
                {currentItem.group} / {currentItem.label}
              </p>
              <h1
                className="truncate text-sm font-semibold tracking-tight sm:text-base"
                style={{ color: "var(--text)" }}
              >
                {currentItem.label}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Global Search / Command Palette trigger */}
            <button
              type="button"
              onClick={onOpenPalette}
              aria-label="Search or jump to (Ctrl+K)"
              className="inline-flex h-9 items-center gap-2 rounded-lg border px-2.5 text-xs transition-colors sm:min-w-[200px] sm:justify-between cursor-pointer"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--text-muted)",
              }}
            >
              <span className="inline-flex items-center gap-1.5">
                <Search className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Search or jump to…</span>
              </span>
              <kbd
                className="hidden rounded border px-1.5 py-0.5 font-mono-num text-[10px] sm:inline"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border)",
                  color: "var(--text-muted)",
                }}
              >
                ⌘K
              </kbd>
            </button>

            {/* Notification Center Bell */}
            <button
              type="button"
              onClick={onOpenNotifications}
              aria-label={`Notifications (${unreadNotifications} unread)`}
              title="Notifications"
              className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors cursor-pointer"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--text-secondary)",
              }}
            >
              <Bell className="h-4 w-4" strokeWidth={1.75} />
              {unreadNotifications > 0 && (
                <span
                  className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold"
                  style={{ backgroundColor: "var(--neg-bar)", color: "#ffffff" }}
                >
                  {unreadNotifications > 9 ? "9+" : unreadNotifications}
                </span>
              )}
            </button>

            {/* Sync / Data Freshness Pill */}
            <span
              className="hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium xl:inline-flex"
              style={{ backgroundColor: pill.bg, color: pill.fg }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: pill.dot }}
                aria-hidden="true"
              />
              {pill.label}
            </span>

            {/* New Quick-Action Menu Button */}
            <button
              type="button"
              onClick={onOpenQuickActions}
              aria-label="New quick action"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90 cursor-pointer"
              style={{
                backgroundColor: "var(--accent)",
                color: "var(--accent-fg)",
              }}
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>New</span>
              <ChevronDown className="hidden h-3 w-3 sm:inline" strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main
          id="main-content"
          className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-5 sm:px-6 lg:pb-24"
        >
          {children}
        </main>
      </div>

      {/* Fixed Mobile Bottom Tab Bar (< 1024px) */}
      <nav
        aria-label="Mobile quick navigation"
        className="fixed inset-x-0 bottom-0 z-20 grid min-h-16 grid-cols-5 border-t pb-[env(safe-area-inset-bottom)] lg:hidden"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
      >
        {(
          [
            { id: "overview" as WorkspaceTab, label: "Home", icon: <LayoutDashboard className="h-4 w-4" strokeWidth={1.75} /> },
            { id: "transactions" as WorkspaceTab, label: "Ledger", icon: <ArrowLeftRight className="h-4 w-4" strokeWidth={1.75} /> },
          ] as const
        ).map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? "page" : undefined}
              className="flex flex-col items-center justify-center gap-1 text-[10px] font-medium cursor-pointer"
              style={{ color: isActive ? "var(--accent)" : "var(--text-muted)" }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}

        {/* Center Quick-Action "+" */}
        <button
          type="button"
          onClick={onOpenQuickActions}
          aria-label="Quick actions"
          className="flex flex-col items-center justify-center cursor-pointer"
        >
          <span
            className="flex h-10 w-10 items-center justify-center rounded-full shadow-sm"
            style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
          >
            <Plus className="h-5 w-5" strokeWidth={1.75} />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab("assistant")}
          aria-current={activeTab === "assistant" ? "page" : undefined}
          className="flex flex-col items-center justify-center gap-1 text-[10px] font-medium cursor-pointer"
          style={{ color: activeTab === "assistant" ? "var(--accent)" : "var(--text-muted)" }}
        >
          <MessageSquare className="h-4 w-4" strokeWidth={1.75} />
          <span>Copilot</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center justify-center gap-1 text-[10px] font-medium cursor-pointer"
          style={{ color: "var(--text-muted)" }}
        >
          <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
