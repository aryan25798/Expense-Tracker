import assert from "node:assert/strict";
import test from "node:test";

function toggleSelection(current, id) {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

function handleSelectionBack(selectionMode) {
  if (selectionMode) return { handled: true, nextSelectionMode: false };
  return { handled: false, nextSelectionMode: false };
}

function formatBulkSummary({ succeeded, skipped, failed }) {
  const parts = [];
  if (succeeded > 0) parts.push(`${succeeded} succeeded`);
  if (skipped > 0) parts.push(`${skipped} skipped`);
  if (failed > 0) parts.push(`${failed} failed`);
  return parts.length > 0 ? parts.join(" · ") : "No records affected.";
}

test("selection toggle retains items across pages", () => {
  let set = new Set();
  set = toggleSelection(set, "p1-a");
  set = toggleSelection(set, "p2-b");
  assert.equal(set.size, 2);
  set = toggleSelection(set, "p1-a");
  assert.equal(set.size, 1);
  assert.equal(set.has("p2-b"), true);
});

test("hardware back button exits selection mode first", () => {
  assert.deepEqual(handleSelectionBack(true), { handled: true, nextSelectionMode: false });
  assert.deepEqual(handleSelectionBack(false), { handled: false, nextSelectionMode: false });
});

test("bulk summary formats partial results clearly", () => {
  assert.equal(
    formatBulkSummary({ succeeded: 9, skipped: 2, failed: 1 }),
    "9 succeeded · 2 skipped · 1 failed",
  );
  assert.equal(formatBulkSummary({ succeeded: 0, skipped: 0, failed: 0 }), "No records affected.");
});
