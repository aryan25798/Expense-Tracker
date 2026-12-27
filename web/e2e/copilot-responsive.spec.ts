import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "large-desktop", width: 1920, height: 1080, expectLabel: true },
  { name: "desktop", width: 1440, height: 900, expectLabel: true },
  { name: "laptop", width: 1366, height: 768, expectLabel: true },
  { name: "small-laptop", width: 1280, height: 800, expectLabel: true },
  { name: "tablet-landscape", width: 1024, height: 768, expectLabel: true },
  { name: "tablet-portrait", width: 768, height: 1024, expectLabel: true },
  { name: "large-mobile", width: 430, height: 932, expectLabel: false },
  { name: "standard-mobile", width: 390, height: 844, expectLabel: false },
  { name: "small-mobile", width: 360, height: 800, expectLabel: false },
  { name: "compact-mobile", width: 320, height: 568, expectLabel: false },
  { name: "mobile-landscape", width: 844, height: 390, expectLabel: true },
] as const;

async function signIn(page: import("@playwright/test").Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /welcome back|sign in/i }).first()).toBeVisible();
  await page.getByLabel(/email/i).fill("qa-meridian@example.com");
  await page.getByLabel(/password/i).fill("QaPassword!123");
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page.getByTestId("global-ai-pill")).toBeVisible({ timeout: 20_000 });
}

test("Global Ask AI pill and chat window are responsive across all 10+ viewports", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);

  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(80);

    // 1. Pill is visible, on-screen, and meets >=44px touch target on mobile
    const pill = page.getByTestId("global-ai-pill");
    await expect(pill, `${vp.name}: pill must be visible`).toBeVisible();
    const pillBox = await pill.boundingBox();
    expect(pillBox, `${vp.name}: pill box`).not.toBeNull();
    expect(pillBox!.x).toBeGreaterThanOrEqual(0);
    expect(pillBox!.y).toBeGreaterThanOrEqual(0);
    expect(pillBox!.x + pillBox!.width).toBeLessThanOrEqual(vp.width + 1);
    expect(pillBox!.y + pillBox!.height).toBeLessThanOrEqual(vp.height + 1);
    expect(pillBox!.height, `${vp.name}: pill height >= 44px`).toBeGreaterThanOrEqual(43.5);
    expect(pillBox!.width, `${vp.name}: pill width >= 44px`).toBeGreaterThanOrEqual(43.5);

    // Zero horizontal overflow when closed
    const closedOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(closedOverflow, `${vp.name}: closed horizontal overflow`).toBeLessThanOrEqual(1);

    // 2. Open panel and verify header, composer, and zero overflow
    await pill.click();
    const panel = page.getByTestId("global-ai-panel");
    await expect(panel, `${vp.name}: panel must open`).toBeVisible();
    const panelBox = await panel.boundingBox();
    expect(panelBox, `${vp.name}: panel box`).not.toBeNull();
    expect(panelBox!.x).toBeGreaterThanOrEqual(-1);
    expect(panelBox!.y).toBeGreaterThanOrEqual(-1);
    expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(vp.width + 1);
    expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(vp.height + 1);

    const composer = page.getByLabel("Message Meridian Copilot");
    await expect(composer, `${vp.name}: composer visible`).toBeVisible();
    const composerBox = await composer.boundingBox();
    expect(composerBox, `${vp.name}: composer inside viewport`).not.toBeNull();
    expect(composerBox!.y + composerBox!.height).toBeLessThanOrEqual(vp.height + 1);

    const openOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(openOverflow, `${vp.name}: open horizontal overflow`).toBeLessThanOrEqual(1);

    // Mobile full-screen assertion (<768px)
    if (vp.width < 768) {
      expect(panelBox!.width, `${vp.name}: full-screen width`).toBeGreaterThanOrEqual(
        vp.width - 2,
      );
    }

    // Close via Close button
    await page.getByRole("button", { name: "Close Copilot" }).click();
    await expect(panel).toBeHidden();
    await expect(pill).toBeVisible();
  }
});

test("Global Ask AI supports Escape, rapid toggles, draft persistence, module context, zoom, dark mode, and offline state", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);

  const pill = page.getByTestId("global-ai-pill");
  const panel = page.getByTestId("global-ai-panel");

  // Rapid open/close 3 times
  for (let i = 0; i < 3; i++) {
    await pill.click();
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
  }

  // Focus returned to launcher pill after Escape
  await expect(pill).toBeFocused();

  // Draft persists across close/reopen and module navigation
  await pill.click();
  const composer = page.getByLabel("Message Meridian Copilot");
  await composer.fill("Draft persistence check across modules");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();

  // Navigate to Transactions while checking module context updates
  await page.getByRole("button", { name: /^transactions$/i }).first().click();
  await pill.click();
  await expect(page.getByTestId("global-ai-context")).toHaveText("Transactions");
  await expect(composer).toHaveValue("Draft persistence check across modules");

  // Offline state shows banner and keeps draft intact
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByTestId("global-ai-offline")).toBeVisible();
  await expect(composer).toHaveValue("Draft persistence check across modules");

  // Reconnect clears banner
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByTestId("global-ai-offline")).toBeHidden();

  // Dark theme & CSS zoom check (80%, 100%, 125%, 150%)
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  for (const z of ["0.8", "1", "1.25", "1.5"]) {
    await page.evaluate((val) => {
      document.documentElement.style.zoom = val;
    }, z);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, `zoom ${z} overflow`).toBeLessThanOrEqual(2);
    await expect(composer).toBeVisible();
  }
  await page.evaluate(() => {
    document.documentElement.style.zoom = "";
    document.documentElement.setAttribute("data-theme", "light");
  });

  // Clean up draft
  await composer.fill("");
  await page.keyboard.press("Escape");
});
