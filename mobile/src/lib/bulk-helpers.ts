/**
 * Pure, testable helpers for Android bulk selection mode and result summaries.
 */

export function toggleSelection(current: Set<string>, id: string): Set<string> {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function selectAllIds(ids: string[]): Set<string> {
  return new Set(ids);
}

export function handleSelectionBack(selectionMode: boolean): {
  handled: boolean;
  nextSelectionMode: boolean;
} {
  if (selectionMode) {
    return { handled: true, nextSelectionMode: false };
  }
  return { handled: false, nextSelectionMode: false };
}

export function formatBulkSummary(counts: {
  succeeded: number;
  skipped: number;
  failed: number;
}): string {
  const parts: string[] = [];
  if (counts.succeeded > 0) parts.push(`${counts.succeeded} succeeded`);
  if (counts.skipped > 0) parts.push(`${counts.skipped} skipped`);
  if (counts.failed > 0) parts.push(`${counts.failed} failed`);
  return parts.length > 0 ? parts.join(" · ") : "No records affected.";
}
