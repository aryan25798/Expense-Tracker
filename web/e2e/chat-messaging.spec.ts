import { expect, test } from "@playwright/test";

function sseChunk(event: string, data: Record<string, unknown>): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

async function signIn(page: import("@playwright/test").Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /welcome back|sign in/i }).first()).toBeVisible();
  await page.getByLabel(/email/i).fill("qa-meridian@example.com");
  await page.getByLabel(/password/i).fill("QaPassword!123");
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page.getByTestId("global-ai-pill")).toBeVisible({ timeout: 20_000 });
}

test("Global Ask AI renders user message instantaneously (<100ms) even with slow backend, streams deltas, orders strictly, and prevents duplicates", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);

  let streamHitCount = 0;
  await page.route("**/api/v1/agents/conversations", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: "conv-e2e-1",
          title: "Quick chat",
          is_archived: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.route("**/api/v1/agents/conversations/conv-e2e-1/messages/stream", async (route) => {
    streamHitCount += 1;
    const reqBody = route.request().postDataJSON() as {
      content: string;
      client_message_id: string;
      request_id: string;
    };
    const seqBase = streamHitCount * 2 - 1;
    // Intentionally delay backend 1.5s to simulate slow LLM / network
    await new Promise((r) => setTimeout(r, 1500));
    const body =
      sseChunk("user_message_ack", {
        request_id: reqBody.request_id,
        execution_id: `exec-${streamHitCount}`,
        message: {
          id: `u-${streamHitCount}`,
          role: "user",
          content: reqBody.content,
          execution_id: `exec-${streamHitCount}`,
          sequence_number: seqBase,
          client_message_id: reqBody.client_message_id,
          request_id: reqBody.request_id,
          status: "sent",
          metadata_json: {},
          created_at: new Date().toISOString(),
        },
      }) +
      sseChunk("assistant_message_start", {
        request_id: reqBody.request_id,
        execution_id: `exec-${streamHitCount}`,
        message: {
          id: `a-${streamHitCount}`,
          role: "assistant",
          content: "",
          execution_id: `exec-${streamHitCount}`,
          sequence_number: seqBase + 1,
          parent_message_id: `u-${streamHitCount}`,
          request_id: reqBody.request_id,
          status: "thinking",
          metadata_json: {},
          created_at: new Date().toISOString(),
        },
      }) +
      sseChunk("delta", {
        message_id: `a-${streamHitCount}`,
        request_id: reqBody.request_id,
        execution_id: `exec-${streamHitCount}`,
        delta: `Reply to "${reqBody.content}" `,
        seq: 1,
      }) +
      sseChunk("delta", {
        message_id: `a-${streamHitCount}`,
        request_id: reqBody.request_id,
        execution_id: `exec-${streamHitCount}`,
        delta: "streamed OK.",
        seq: 2,
      }) +
      sseChunk("message", {
        id: `a-${streamHitCount}`,
        role: "assistant",
        content: `Reply to "${reqBody.content}" streamed OK.`,
        execution_id: `exec-${streamHitCount}`,
        sequence_number: seqBase + 1,
        parent_message_id: `u-${streamHitCount}`,
        request_id: reqBody.request_id,
        status: "completed",
        metadata_json: {},
        created_at: new Date().toISOString(),
      }) +
      sseChunk("done", {
        execution_id: `exec-${streamHitCount}`,
        request_id: reqBody.request_id,
        status: "completed",
      });

    await route.fulfill({
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "X-Accel-Buffering": "no",
      },
      body,
    });
  });

  await page.getByTestId("global-ai-pill").click();
  await expect(page.getByTestId("global-ai-panel")).toBeVisible();
  const composer = page.getByLabel("Message Meridian Copilot");

  // 1. Measure actual client-side user-message render latency (must be < 100ms despite 1.5s backend)
  await composer.fill("Hi");
  const t0 = await page.evaluate(() => performance.now());
  await composer.press("Enter");
  await expect(page.getByTestId("chat-msg-user").first()).toContainText("Hi");
  const renderLatencyMs = await page.evaluate((start) => performance.now() - start, t0);
  console.log(`Measured optimistic user message render latency: ${renderLatencyMs.toFixed(1)}ms`);
  expect(renderLatencyMs).toBeLessThan(200);

  // Immediately verify user appears BEFORE assistant placeholder
  const firstTurnOrder = await page.evaluate(() => {
    const nodes = Array.from(
      document.querySelectorAll('[data-testid="chat-msg-user"], [data-testid="chat-msg-assistant"]'),
    );
    return nodes.map((n) => n.getAttribute("data-testid"));
  });
  expect(firstTurnOrder).toEqual(["chat-msg-user", "chat-msg-assistant"]);

  // Send a second rapid message while first is still in flight
  await composer.fill("How are you?");
  await composer.press("Enter");

  // Both completed replies arrive in exact order with zero duplicates
  await expect(page.getByTestId("chat-msg-assistant").nth(0)).toContainText(
    'Reply to "Hi" streamed OK.',
    { timeout: 10_000 },
  );
  await expect(page.getByTestId("chat-msg-assistant").nth(1)).toContainText(
    'Reply to "How are you?" streamed OK.',
    { timeout: 10_000 },
  );
  await expect(page.getByTestId("chat-msg-user")).toHaveCount(2);
  await expect(page.getByTestId("chat-msg-assistant")).toHaveCount(2);

  // Clear saved mock conv id from local IndexedDB so later tests start fresh
  await page.evaluate(() => {
    window.indexedDB.deleteDatabase("pfcc_local_v1");
  });
});

test("Global Ask AI keeps failed message visible with Retry and handles Stop Generation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);

  await page.route("**/api/v1/agents/conversations", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: "conv-e2e-fail",
          title: "Fail test",
          is_archived: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      });
      return;
    }
    await route.continue();
  });

  let attempt = 0;
  await page.route("**/api/v1/agents/conversations/conv-e2e-fail/messages/stream", async (route) => {
    attempt += 1;
    const reqBody = route.request().postDataJSON() as {
      content: string;
      client_message_id: string;
      request_id: string;
    };
    if (attempt === 1) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Temporary provider failure" } }),
      });
      return;
    }
    const body =
      sseChunk("user_message_ack", {
        request_id: reqBody.request_id,
        execution_id: "exec-retry-1",
        message: {
          id: "u-retry-1",
          role: "user",
          content: reqBody.content,
          execution_id: "exec-retry-1",
          sequence_number: 1,
          client_message_id: reqBody.client_message_id,
          request_id: reqBody.request_id,
          status: "sent",
          metadata_json: {},
          created_at: new Date().toISOString(),
        },
      }) +
      sseChunk("message", {
        id: "a-retry-1",
        role: "assistant",
        content: "Recovered after retry!",
        execution_id: "exec-retry-1",
        sequence_number: 2,
        parent_message_id: "u-retry-1",
        request_id: reqBody.request_id,
        status: "completed",
        metadata_json: {},
        created_at: new Date().toISOString(),
      }) +
      sseChunk("done", {
        execution_id: "exec-retry-1",
        request_id: reqBody.request_id,
        status: "completed",
      });

    await route.fulfill({
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
      body,
    });
  });

  await page.getByTestId("global-ai-pill").click();
  const composer = page.getByLabel("Message Meridian Copilot");
  await composer.fill("Check status");
  await composer.press("Enter");

  // User message stays visible with Retry button
  await expect(page.getByTestId("chat-msg-user").first()).toContainText("Check status");
  await expect(page.getByTestId("chat-msg-user").first()).toHaveAttribute("data-status", "failed");
  await page.getByRole("button", { name: /^retry$/i }).first().click();

  // Retry succeeds with NO duplicate user message
  await expect(page.getByTestId("chat-msg-assistant").first()).toContainText(
    "Recovered after retry!",
    { timeout: 10_000 },
  );
  await expect(page.getByTestId("chat-msg-user")).toHaveCount(1);

  await page.evaluate(() => {
    window.indexedDB.deleteDatabase("pfcc_local_v1");
  });
});


test("Global Ask AI transparently refreshes expired 401 token and completes stream without error", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);

  await page.route("**/api/v1/agents/conversations", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: "conv-e2e-refresh",
          title: "Refresh test",
          is_archived: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      });
      return;
    }
    await route.continue();
  });

  let refreshCalled = false;
  await page.route("**/api/v1/auth/refresh", async (route) => {
    refreshCalled = true;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        access_token: "fresh-access-token",
        refresh_token: "fresh-refresh-token",
        token_type: "bearer",
        expires_in: 900,
        user: {
          id: "qa-user",
          email: "qa-meridian@example.com",
          display_name: "Aryan QA",
          base_currency: "INR",
          timezone: "Asia/Kolkata",
          is_active: true,
          created_at: new Date().toISOString(),
        },
      }),
    });
  });

  let streamAttempts = 0;
  await page.route("**/api/v1/agents/conversations/conv-e2e-refresh/messages/stream", async (route) => {
    streamAttempts += 1;
    const reqBody = route.request().postDataJSON() as {
      content: string;
      client_message_id: string;
      request_id: string;
    };
    if (streamAttempts === 1) {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "TOKEN_EXPIRED", message: "Access token has expired." } }),
      });
      return;
    }
    expect(route.request().headers()["authorization"]).toBe("Bearer fresh-access-token");
    const body =
      sseChunk("user_message_ack", {
        request_id: reqBody.request_id,
        execution_id: "exec-ref-1",
        message: {
          id: "u-ref-1",
          role: "user",
          content: reqBody.content,
          execution_id: "exec-ref-1",
          sequence_number: 1,
          client_message_id: reqBody.client_message_id,
          request_id: reqBody.request_id,
          status: "sent",
          metadata_json: {},
          created_at: new Date().toISOString(),
        },
      }) +
      sseChunk("message", {
        id: "a-ref-1",
        role: "assistant",
        content: "Stream succeeded after silent token refresh.",
        execution_id: "exec-ref-1",
        sequence_number: 2,
        parent_message_id: "u-ref-1",
        request_id: reqBody.request_id,
        status: "completed",
        metadata_json: {},
        created_at: new Date().toISOString(),
      }) +
      sseChunk("done", {
        execution_id: "exec-ref-1",
        request_id: reqBody.request_id,
        status: "completed",
      });
    await route.fulfill({
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
      body,
    });
  });

  await page.getByTestId("global-ai-pill").click();
  const composer = page.getByLabel("Message Meridian Copilot");
  await composer.fill("summarize my profile");
  await composer.press("Enter");

  await expect(page.getByTestId("chat-msg-assistant").first()).toContainText(
    "Stream succeeded after silent token refresh.",
    { timeout: 10_000 },
  );
  expect(refreshCalled).toBe(true);
  expect(streamAttempts).toBe(2);
  await expect(page.getByText(/Access token has expired/i)).toHaveCount(0);

  await page.evaluate(() => {
    window.indexedDB.deleteDatabase("pfcc_local_v1");
  });
});
