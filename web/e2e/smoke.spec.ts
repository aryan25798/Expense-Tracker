import { expect, test } from "@playwright/test";

test("Meridian login and core P3 flows smoke test", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /welcome back|sign in/i }).first()).toBeVisible();

  await page.getByLabel(/email/i).fill("qa-meridian@example.com");
  await page.getByLabel(/password/i).fill("QaPassword!123");
  await page.getByRole("button", { name: /sign in/i }).click();

  await expect(page.getByText("Financial Insights & 30-Day Runway")).toBeVisible({ timeout: 15_000 });

  // Verify Analytics FIRE simulator renders and runs
  await page.getByRole("button", { name: /analytics/i }).first().click();
  await expect(page.getByText("Wealth & FIRE Scenario Simulator")).toBeVisible();
  await page.getByRole("button", { name: /run projection/i }).click();
  await expect(page.getByText(/nominal corpus/i)).toBeVisible({ timeout: 10_000 });

  // Verify Net Worth multi-currency FX card
  await page.getByRole("button", { name: /net worth/i }).first().click();
  await expect(page.getByText("Multi-Currency Snapshot")).toBeVisible({ timeout: 10_000 });

  // Verify Tax FY selector and version
  await page.getByRole("button", { name: /tax/i }).first().click();
  await expect(page.getByText("IN-FY2025-26-v2")).toBeVisible({ timeout: 10_000 });
});
