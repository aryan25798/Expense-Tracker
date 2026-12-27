import assert from "node:assert/strict";
import test from "node:test";
import {
  copilotMetaKey,
  createOptimisticMobileTurn,
  getCopilotLayoutMode,
  mergePaginatedMessages,
  reconcileMobileMessages,
  sortMobileMessages,
} from "../src/lib/copilot-helpers.ts";

test("getCopilotLayoutMode handles compact, standard, landscape, and tablet sizes", () => {
  assert.deepEqual(getCopilotLayoutMode(320, 568), {
    pillMode: "icon",
    modalMode: "fullscreen",
    sheetMaxWidth: 320,
    isLandscape: false,
  });

  assert.deepEqual(getCopilotLayoutMode(390, 844), {
    pillMode: "pill",
    modalMode: "fullscreen",
    sheetMaxWidth: 390,
    isLandscape: false,
  });

  const landscapePhone = getCopilotLayoutMode(844, 390);
  assert.equal(landscapePhone.isLandscape, true);
  assert.equal(landscapePhone.modalMode, "sheet");

  const tablet = getCopilotLayoutMode(768, 1024);
  assert.equal(tablet.pillMode, "pill");
  assert.equal(tablet.modalMode, "sheet");
  assert.equal(tablet.sheetMaxWidth, Math.round(768 * 0.62));
  assert.equal(tablet.isLandscape, false);
});

test("mergePaginatedMessages prepends earlier messages without duplicates", () => {
  const earlier = [
    { id: "1", content: "first" },
    { id: "2", content: "second" },
    { id: "3", content: "dup" },
  ];
  const current = [
    { id: "3", content: "dup" },
    { id: "4", content: "fourth" },
  ];
  const merged = mergePaginatedMessages(earlier, current);
  assert.deepEqual(
    merged.map((m) => m.id),
    ["1", "2", "3", "4"],
  );
});

test("copilotMetaKey scopes keys per user", () => {
  assert.equal(copilotMetaKey("u-123", "draft"), "copilot_draft:u-123");
  assert.equal(copilotMetaKey("u-123", "conv"), "copilot_conv:u-123");
  assert.equal(copilotMetaKey("  ", "draft"), "copilot_draft:anon");
});

test("mobile optimistic turn ordering and reconciliation prevent duplicates and preserve user-first order", () => {
  const pair = createOptimisticMobileTurn({
    content: "Hi",
    clientMessageId: "mob-c1",
    requestId: "mob-r1",
    baseOrder: 10,
    nowIso: "2026-12-27T10:00:00Z",
  });

  const sorted = sortMobileMessages([pair.assistantMessage, pair.userMessage]);
  assert.equal(sorted[0].role, "user");
  assert.equal(sorted[1].role, "assistant");

  const reconciled = reconcileMobileMessages(sorted, [
    {
      id: "srv-u",
      role: "user",
      content: "Hi",
      execution_id: "ex-1",
      sequence_number: 1,
      client_message_id: "mob-c1",
      request_id: "mob-r1",
      status: "sent",
      created_at: "2026-12-27T10:00:00Z",
    },
    {
      id: "srv-a",
      role: "assistant",
      content: "Hello from Meridian!",
      execution_id: "ex-1",
      sequence_number: 2,
      request_id: "mob-r1",
      status: "completed",
      created_at: "2026-12-27T10:00:01Z",
    },
  ]);

  assert.equal(reconciled.length, 2);
  assert.equal(reconciled[0].serverId, "srv-u");
  assert.equal(reconciled[1].content, "Hello from Meridian!");
});
