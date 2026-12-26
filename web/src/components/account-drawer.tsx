"use client";

import React, { useState, type FormEvent } from "react";
import { apiClient, ApiError, type AccountType } from "@/lib/api-client";
import { Button, Drawer, ErrorBanner, FormField, Input, Select } from "./ui/primitives";
import { useToast } from "./ui/toast";

export function AccountDrawer({
  open,
  currency,
  onClose,
  onCreated,
}: {
  open: boolean;
  currency: string;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [accType, setAccType] = useState<AccountType>("asset");
  const [subtype, setSubtype] = useState("bank");
  const [opening, setOpening] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Account name is required.");
      return;
    }
    setSubmitting(true);
    try {
      await apiClient.createAccount({
        name: name.trim(),
        account_type: accType,
        subtype,
        currency,
        opening_balance: opening.trim() ? opening.trim() : null,
      });
      setName("");
      setOpening("");
      onClose();
      toast.push({ tone: "success", message: "Account created." });
      await onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create account.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="New account"
      subtitle="Add a bank account, credit card, wallet, or ledger category."
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {error && <ErrorBanner message={error} />}
        <FormField label="Account name" htmlFor="new-acc-name">
          <Input
            id="new-acc-name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. HDFC Savings"
          />
        </FormField>
        <FormField label="Account type" htmlFor="new-acc-type">
          <Select
            id="new-acc-type"
            value={accType}
            onChange={(e) => setAccType(e.target.value as AccountType)}
          >
            <option value="asset">Asset (Bank, Cash, Investment)</option>
            <option value="liability">Liability (Credit Card, Loan)</option>
            <option value="expense">Expense Category</option>
            <option value="income">Income Category</option>
            <option value="equity">Equity</option>
          </Select>
        </FormField>
        <FormField label="Subtype" htmlFor="new-acc-subtype">
          <Select
            id="new-acc-subtype"
            value={subtype}
            onChange={(e) => setSubtype(e.target.value)}
          >
            <option value="bank">Bank account</option>
            <option value="cash">Cash</option>
            <option value="credit_card">Credit card</option>
            <option value="investment">Investment</option>
            <option value="loan">Loan</option>
            <option value="general">General</option>
          </Select>
        </FormField>
        <FormField
          label={`Opening balance (${currency})`}
          htmlFor="new-acc-opening"
          hint="Optional. Posted automatically against Opening Balance Equity."
        >
          <Input
            id="new-acc-opening"
            inputMode="decimal"
            value={opening}
            onChange={(e) => setOpening(e.target.value)}
            placeholder="0.00"
            className="font-mono-num"
          />
        </FormField>
        <div className="flex justify-end gap-2 pt-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={submitting}>
            Create account
          </Button>
        </div>
      </form>
    </Drawer>
  );
}
