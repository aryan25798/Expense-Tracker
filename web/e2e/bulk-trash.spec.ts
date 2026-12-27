import { expect, test } from "@playwright/test";

test("Meridian Trash view and bulk selection controls render cleanly", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /welcome back|sign in/i }).first()).toBeVisible();

  await page.getByLabel(/email/i).fill("qa-meridian@example.com");
  await page.getByLabel(/password/i).fill("QaPassword!123");
  await page.getByRole("button", { name: /sign in/i }).click();

  await expect(page.getByText("Financial Insights & 30-Day Runway")).toBeVisible({ timeout: 15_000 });

  // Verify Trash view renders cleanly with module filter & Empty Trash button
  await page.getByRole("button", { name: /^trash$/i }).first().click();
  await expect(page.getByText(/Trash \/ Recently Deleted/i)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: /empty trash/i })).toBeVisible();

  // Verify Accounts selection mode toggle
  await page.getByRole("button", { name: /accounts/i }).first().click();
  await page.getByRole("button", { name: /^select$/i }).first().click();
  await expect(page.getByRole("button", { name: /^done$/i }).first()).toBeVisible();
});
