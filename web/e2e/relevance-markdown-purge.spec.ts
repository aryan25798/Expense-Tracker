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

test("AI chat renders headings, bold, lists, tables, and code blocks with zero raw markdown and neutralizes XSS", async ({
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
          id: "conv-md-1",
          title: "Markdown test",
          is_archived: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      });
      return;
    }
    await route.continue();
  });

  const mdSample = [
    "## Financial Summary",
    "",
    "Your **net worth** is growing steadily:",
    "",
    "- **Assets**: ₹5,00,000",
    "- **Liabilities**: ₹1,20,000",
    "",
    "| Category | Amount |",
    "| --- | --- |",
    "| Savings | ₹3,80,000 |",
    "",
    "```python",
    "net_worth = 500000 - 120000",
    "```",
    "",
    "[Unsafe Link](javascript:alert(1)) and <script>window.__xss=1</script>",
  ].join("\n");

  await page.route("**/api/v1/agents/conversations/conv-md-1/messages/stream", async (route) => {
    const reqBody = route.request().postDataJSON() as {
      content: string;
      client_message_id: string;
      request_id: string;
    };
    const body =
      sseChunk("user_message_ack", {
        request_id: reqBody.request_id,
        execution_id: "exec-md-1",
        message: {
          id: "u-md-1",
          role: "user",
          content: reqBody.content,
          execution_id: "exec-md-1",
          sequence_number: 1,
          client_message_id: reqBody.client_message_id,
          request_id: reqBody.request_id,
          status: "sent",
          metadata_json: {},
          created_at: new Date().toISOString(),
        },
      }) +
      sseChunk("message", {
        id: "a-md-1",
        role: "assistant",
        content: mdSample,
        execution_id: "exec-md-1",
        sequence_number: 2,
        parent_message_id: "u-md-1",
        request_id: reqBody.request_id,
        status: "completed",
        metadata_json: {},
        created_at: new Date().toISOString(),
      }) +
      sseChunk("done", {
        execution_id: "exec-md-1",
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
  await composer.fill("Summarize my finances");
  await composer.press("Enter");

  const assistantBubble = page.getByTestId("chat-msg-assistant").first();
  await expect(assistantBubble.locator("h2")).toContainText("Financial Summary", {
    timeout: 10_000,
  });
  await expect(assistantBubble.locator("strong", { hasText: "net worth" })).toBeVisible();
  await expect(assistantBubble.locator("ul li")).toHaveCount(2);
  await expect(assistantBubble.locator("table th", { hasText: "Category" })).toBeVisible();
  await expect(assistantBubble.locator("pre code")).toContainText("net_worth = 500000 - 120000");
  await expect(assistantBubble.getByRole("button", { name: /copy python code/i })).toBeVisible();

  // No raw markdown symbols in rendered text
  const renderedText = await assistantBubble.innerText();
  expect(renderedText).not.toContain("## ");
  expect(renderedText).not.toContain("**Assets**");

  // XSS strictly neutralized
  const xssRan = await page.evaluate(() => (window as { __xss?: number }).__xss ?? 0);
  expect(xssRan).toBe(0);

  // Copy & Regenerate controls visible on completed assistant message
  await expect(assistantBubble.getByRole("button", { name: /copy response/i })).toBeVisible();
  await expect(assistantBubble.getByRole("button", { name: /regenerate response/i })).toBeVisible();

  await page.evaluate(() => {
    window.indexedDB.deleteDatabase("pfcc_local_v1");
  });
});

test("Settings Data & Privacy purge dialog previews counts and enforces password + confirmation phrase without deleting QA account", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);

  await page.getByRole("button", { name: /^settings$/i }).first().click();
  await page.getByRole("tab", { name: /data & privacy/i }).click();
  await expect(page.getByText(/Danger Zone — Delete All Account Data/i)).toBeVisible();

  await page.getByRole("button", { name: /delete all account data/i }).click();
  const dialog = page.getByRole("dialog", { name: /delete all account data/i });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Financial Accounts, Ledger/i)).toBeVisible({ timeout: 10_000 });
  await expect(dialog.getByText("Private storage objects", { exact: true })).toBeVisible();

  await dialog.getByRole("button", { name: /continue to confirmation/i }).click();
  const confirmBtn = dialog.getByRole("button", { name: /permanently delete everything/i });
  await expect(confirmBtn).toBeDisabled();

  await dialog.getByLabel(/current password/i).fill("SomePassword");
  await dialog.getByLabel(/type "DELETE MY ACCOUNT DATA"/i).fill("WRONG PHRASE");
  await expect(confirmBtn).toBeDisabled();

  await dialog.getByLabel(/type "DELETE MY ACCOUNT DATA"/i).fill("DELETE MY ACCOUNT DATA");
  await expect(confirmBtn).toBeEnabled();

  // Safely close without deleting the QA account
  await dialog.getByRole("button", { name: /close delete account dialog/i }).click();
  await expect(dialog).toBeHidden();
});
