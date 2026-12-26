"use client";

import React from "react";
import { Button } from "./primitives";

/**
 * Reusable cursor-pagination footer control for tables, feeds, and drawers.
 */
export function PaginationBar({
  itemCount,
  hasMore,
  loading = false,
  onLoadMore,
  label = "items",
}: {
  itemCount: number;
  hasMore: boolean;
  loading?: boolean;
  onLoadMore: () => void;
  label?: string;
}) {
  if (itemCount === 0 && !hasMore) return null;

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3 text-xs"
      style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
    >
      <span>
        Showing <strong style={{ color: "var(--text)" }}>{itemCount}</strong> {label}
        {hasMore ? " (more available)" : ""}
      </span>
      {hasMore && (
        <Button size="sm" variant="secondary" loading={loading} onClick={onLoadMore}>
          Load more
        </Button>
      )}
    </div>
  );
}
