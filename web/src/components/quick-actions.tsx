"use client";

import React from "react";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CreditCard,
  FolderOpen,
  Landmark,
  MessageSquare,
  Receipt,
  Repeat,
  Target,
  Wallet,
} from "lucide-react";
import { Drawer } from "./ui/primitives";

export type QuickActionId =
  | "expense"
  | "income"
  | "transfer"
  | "card_payment"
  | "account"
  | "subscription"
  | "bill"
  | "investment"
  | "goal"
  | "statement"
  | "ask_ai";

export interface QuickActionDef {
  id: QuickActionId;
  label: string;
  description: string;
  shortcut?: string;
  icon: React.ReactNode;
}

export const QUICK_ACTIONS: QuickActionDef[] = [
  {
    id: "expense",
    label: "Add expense",
    description: "Record money spent from an account or card",
    shortcut: "E",
    icon: <ArrowUpRight className="h-4 w-4" style={{ color: "var(--neg-text)" }} />,
  },
  {
    id: "income",
    label: "Add income",
    description: "Record salary, refund, or other inflow",
    shortcut: "I",
    icon: <ArrowDownLeft className="h-4 w-4" style={{ color: "var(--pos-text)" }} />,
  },
  {
    id: "transfer",
    label: "Add transfer",
    description: "Move funds between two accounts",
    shortcut: "T",
    icon: <ArrowLeftRight className="h-4 w-4" style={{ color: "var(--info-text)" }} />,
  },
  {
    id: "card_payment",
    label: "Record card payment",
    description: "Settle a credit card liability without double-counting",
    icon: <CreditCard className="h-4 w-4" style={{ color: "var(--accent)" }} />,
  },
  {
    id: "account",
    label: "Add account",
    description: "Create a bank, cash, credit card, or category ledger",
    icon: <Wallet className="h-4 w-4" />,
  },
  {
    id: "subscription",
    label: "Add subscription",
    description: "Track a recurring service and renewal date",
    icon: <Repeat className="h-4 w-4" />,
  },
  {
    id: "bill",
    label: "Add bill / EMI",
    description: "Schedule an upcoming bill or loan EMI",
    icon: <Receipt className="h-4 w-4" />,
  },
  {
    id: "investment",
    label: "Add investment",
    description: "Record a stock, mutual fund, FD, or asset holding",
    icon: <Landmark className="h-4 w-4" />,
  },
  {
    id: "goal",
    label: "Add goal",
    description: "Set a savings or wealth target",
    icon: <Target className="h-4 w-4" />,
  },
  {
    id: "statement",
    label: "Upload statement",
    description: "Import a CSV, XLSX, or PDF bank statement",
    icon: <FolderOpen className="h-4 w-4" />,
  },
  {
    id: "ask_ai",
    label: "Ask AI Copilot",
    description: "Get analysis backed by your real ledger",
    icon: <MessageSquare className="h-4 w-4" strokeWidth={1.75} style={{ color: "var(--accent)" }} />,
  },
];

export function QuickActionsSheet({
  open,
  onClose,
  onAction,
}: {
  open: boolean;
  onClose: () => void;
  onAction: (id: QuickActionId) => void;
}) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Quick actions"
      subtitle="Jump straight into a common financial task"
    >
      <div className="grid gap-1.5">
        {QUICK_ACTIONS.map((action) => (
          <button
            key={action.id}
            type="button"
            onClick={() => {
              onClose();
              onAction(action.id);
            }}
            className="flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer"
            style={{
              backgroundColor: "var(--surface)",
              borderColor: "var(--border)",
            }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-secondary)" }}
              >
                {action.icon}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium" style={{ color: "var(--text)" }}>
                  {action.label}
                </p>
                <p className="truncate text-xs" style={{ color: "var(--text-muted)" }}>
                  {action.description}
                </p>
              </div>
            </div>
            {action.shortcut && (
              <kbd
                className="hidden shrink-0 rounded border px-1.5 py-0.5 font-mono-num text-[10px] sm:inline"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border)",
                  color: "var(--text-muted)",
                }}
              >
                {action.shortcut}
              </kbd>
            )}
          </button>
        ))}
      </div>
    </Drawer>
  );
}
