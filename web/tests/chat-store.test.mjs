import assert from "node:assert/strict";
import test from "node:test";
import {
  applyAssistantCancelled,
  applyAssistantComplete,
  applyAssistantDelta,
  applyTurnFailure,
  applyUserAck,
  createOptimisticTurnPair,
  reconcileServerMessages,
  sortChatMessages,
} from "../src/lib/chat-store-core.ts";

test("assistant can never appear before its user message even when arriving out of order", () => {
  const { userMessage, assistantMessage } = createOptimisticTurnPair({
    content: "Hi",
    clientMessageId: "c1",
    requestId: "r1",
    baseOrder: 10,
    nowIso: "2026-12-27T10:00:01Z",
  });

  // Deliberately insert assistant BEFORE user with earlier timestamp
  const ordered = sortChatMessages([
    { ...assistantMessage, createdAt: "2026-12-27T10:00:00Z" },
    { ...userMessage, createdAt: "2026-12-27T10:00:05Z" },
  ]);

  assert.equal(ordered[0].role, "user");
  assert.equal(ordered[1].role, "assistant");
});

test("reconcileServerMessages deduplicates optimistic messages on ack without changing localKey", () => {
  const { userMessage, assistantMessage } = createOptimisticTurnPair({
    content: "Hi 👋",
    clientMessageId: "c-emoji",
    requestId: "r-emoji",
    baseOrder: 10,
    nowIso: "2026-12-27T10:00:00Z",
  });
  const initial = [userMessage, assistantMessage];

  const afterAck = applyUserAck(
    initial,
    {
      id: "srv-u-1",
      role: "user",
      content: "Hi 👋",
      execution_id: "exec-1",
      sequence_number: 1,
      client_message_id: "c-emoji",
      request_id: "r-emoji",
      status: "sent",
      created_at: "2026-12-27T10:00:00Z",
    },
    "exec-1",
    "r-emoji",
  );
  assert.equal(afterAck.length, 2);
  assert.equal(afterAck[0].serverId, "srv-u-1");
  assert.equal(afterAck[0].localKey, "c-emoji");
  assert.equal(afterAck[0].status, "sent");

  const reconciled = reconcileServerMessages(afterAck, [
    {
      id: "srv-u-1",
      role: "user",
      content: "Hi 👋",
      execution_id: "exec-1",
      sequence_number: 1,
      client_message_id: "c-emoji",
      request_id: "r-emoji",
      status: "sent",
      created_at: "2026-12-27T10:00:00Z",
    },
    {
      id: "srv-a-1",
      role: "assistant",
      content: "Hello! How can I help?",
      execution_id: "exec-1",
      sequence_number: 2,
      request_id: "r-emoji",
      parent_message_id: "srv-u-1",
      status: "completed",
      created_at: "2026-12-27T10:00:01Z",
    },
  ]);

  assert.equal(reconciled.length, 2);
  assert.equal(reconciled[0].role, "user");
  assert.equal(reconciled[1].content, "Hello! How can I help?");
});

test("streaming deltas ignore duplicates and late events after cancellation", () => {
  const { userMessage, assistantMessage } = createOptimisticTurnPair({
    content: "Explain budgets",
    clientMessageId: "c-stream",
    requestId: "r-stream",
    baseOrder: 10,
    nowIso: "2026-12-27T10:00:00Z",
  });
  let state = [userMessage, assistantMessage];

  state = applyAssistantDelta(state, { requestId: "r-stream", delta: "First ", seq: 1 });
  state = applyAssistantDelta(state, { requestId: "r-stream", delta: "First ", seq: 1 }); // duplicate
  state = applyAssistantDelta(state, { requestId: "r-stream", delta: "second.", seq: 2 });
  assert.equal(state[1].content, "First second.");
  assert.equal(state[1].status, "streaming");

  // User presses Stop
  state = applyAssistantCancelled(state, "r-stream");
  assert.equal(state[1].status, "cancelled");

  // Late chunk & late complete MUST be ignored
  state = applyAssistantDelta(state, { requestId: "r-stream", delta: " LATE!", seq: 3 });
  state = applyAssistantComplete(
    state,
    {
      id: "srv-a-late",
      role: "assistant",
      content: "First second. LATE!",
      execution_id: "exec-late",
      request_id: "r-stream",
      status: "completed",
      created_at: "2026-12-27T10:00:03Z",
    },
    "r-stream",
  );
  assert.equal(state[1].status, "cancelled");
  assert.equal(state[1].content, "First second.");
});

test("rapid consecutive turns preserve exact send order", () => {
  const t1 = createOptimisticTurnPair({
    content: "Hi",
    clientMessageId: "c1",
    requestId: "r1",
    baseOrder: 10,
    nowIso: "2026-12-27T10:00:00Z",
  });
  const t2 = createOptimisticTurnPair({
    content: "How are you?",
    clientMessageId: "c2",
    requestId: "r2",
    baseOrder: 12,
    nowIso: "2026-12-27T10:00:00Z",
  });
  const t3 = createOptimisticTurnPair({
    content: "Check my expenses.",
    clientMessageId: "c3",
    requestId: "r3",
    baseOrder: 14,
    nowIso: "2026-12-27T10:00:00Z",
  });

  const sorted = sortChatMessages([
    t3.assistantMessage,
    t1.assistantMessage,
    t2.userMessage,
    t1.userMessage,
    t3.userMessage,
    t2.assistantMessage,
  ]);
  assert.deepEqual(
    sorted.map((m) => `${m.role}:${m.requestId}`),
    ["user:r1", "assistant:r1", "user:r2", "assistant:r2", "user:r3", "assistant:r3"],
  );
});

test("turn failure keeps user message visible and marks failed correctly", () => {
  const { userMessage, assistantMessage } = createOptimisticTurnPair({
    content: "Status?",
    clientMessageId: "c-fail",
    requestId: "r-fail",
    baseOrder: 10,
    nowIso: "2026-12-27T10:00:00Z",
  });
  const failed = applyTurnFailure([userMessage, assistantMessage], "r-fail", "HTTP 500", false);
  assert.equal(failed[0].status, "failed");
  assert.equal(failed[0].content, "Status?");
  assert.equal(failed[1].status, "failed");
});
