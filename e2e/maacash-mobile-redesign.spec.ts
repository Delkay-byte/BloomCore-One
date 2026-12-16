import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  loginAdmin,
  loginCollector,
  loginCustomer,
  loginPlatform,
  loginWorker,
  waitForHydration,
} from "./helpers";

/**
 * Mobile-first redesign evidence.
 *
 * Phones are the primary device for almost every MaaCash user, so each role
 * shell must expose a touch-friendly bottom navigation bar below 768px and
 * its own desktop navigation from 768px upward. Screenshots are written to
 * `test-results/redesign/` at 360, 390, 768 and 1440 CSS pixels.
 */

const WIDTHS = [320, 360, 390, 430, 768, 1024, 1440] as const;
const EVIDENCE_DIR = join("test-results", "redesign");
mkdirSync(EVIDENCE_DIR, { recursive: true });

async function assertNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 2);
}

async function assertTouchTargets(locator: Locator, minimum = 44) {
  const count = await locator.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const box = await locator.nth(index).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(minimum);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(minimum);
  }
}

async function sweepRole(
  page: Page,
  role: string,
  slug: string,
  options: { desktopSelector: string; desktopIsOffscreenDrawer?: boolean }
) {
  const bottomNav = page.getByRole("navigation", { name: "Primary navigation" });

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(250);
    await page.screenshot({
      path: join(EVIDENCE_DIR, `${role}-${width}-${slug}.png`),
      fullPage: true,
    });
    await assertNoPageOverflow(page);

    if (width < 768) {
      await expect(bottomNav).toBeVisible();
      await assertTouchTargets(bottomNav.locator("a, button"));
      if (options.desktopIsOffscreenDrawer) {
        const box = await page.locator(options.desktopSelector).boundingBox();
        expect(box ? box.x + box.width : 0).toBeLessThanOrEqual(1);
      } else {
        await expect(page.locator(options.desktopSelector)).toBeHidden();
      }
    } else {
      await expect(bottomNav).toBeHidden();
      await expect(page.locator(options.desktopSelector)).toBeVisible();
    }
  }
}

test.describe("mobile-first role shells", () => {
  test("MoMo agent", async ({ page }) => {
    await loginWorker(page);
    await expect(page.getByRole("heading", { name: /E2E MoMo Agent/ })).toBeVisible();
    await sweepRole(page, "worker", "dashboard", { desktopSelector: "nav.app-top-nav" });

    // More opens the full menu as a touch-friendly sheet.
    await page.setViewportSize({ width: 390, height: 844 });
    const bottomNav = page.getByRole("navigation", { name: "Primary navigation" });
    await bottomNav.getByRole("button", { name: "More" }).click();
    const sheet = page.getByRole("dialog", { name: "MaaCash menu" });
    await expect(sheet).toBeVisible();
    await assertTouchTargets(sheet.locator("a"));
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await bottomNav.getByRole("button", { name: "More" }).click();
    await sheet.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/worker\/settings/);
  });

  test("Susu collector", async ({ page }) => {
    await loginCollector(page);
    await expect(page.getByText("Today's Collections")).toBeVisible({ timeout: 30_000 });
    await sweepRole(page, "collector", "dashboard", { desktopSelector: "nav.app-top-nav" });
  });

  test("Customer portal", async ({ page }) => {
    await loginCustomer(page);
    await expect(page.getByRole("heading", { name: /E2E Customer A/ })).toBeVisible();
    await sweepRole(page, "customer", "dashboard", { desktopSelector: "nav.app-top-nav" });

    await page.setViewportSize({ width: 390, height: 844 });
    const bottomNav = page.getByRole("navigation", { name: "Primary navigation" });
    await bottomNav.getByRole("button", { name: "More" }).click();
    const sheet = page.getByRole("dialog", { name: "My account" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("link", { name: "My Profile" }).click();
    await expect(page).toHaveURL(/\/customer\/profile/);
  });

  test("Business administration", async ({ page }) => {
    await loginAdmin(page);
    await expect(page.getByRole("region", { name: "MoMo module" })).toBeVisible({
      timeout: 30_000,
    });
    await sweepRole(page, "admin", "dashboard", {
      desktopSelector: "#admin-navigation",
      desktopIsOffscreenDrawer: true,
    });
  });

  test("Platform administration", async ({ page }) => {
    await loginPlatform(page);
    await sweepRole(page, "platform", "dashboard", {
      desktopSelector: "#platform-navigation",
      desktopIsOffscreenDrawer: true,
    });
  });
});

test.describe("persistent mobile navigation", () => {
  test("worker History keeps the bottom navigation on every entry path", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWorker(page);
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav).toBeVisible();

    await nav.getByRole("link", { name: "History" }).click();
    await expect(page).toHaveURL(/\/worker\/transactions/);
    await expect(nav).toBeVisible();

    await page.reload();
    await expect(nav).toBeVisible();

    await page.goto("/worker/transactions");
    await expect(nav).toBeVisible();

    await nav.getByRole("link", { name: "Home" }).click();
    await expect(page).toHaveURL(/\/worker\/dashboard/);
    await expect(nav).toBeVisible();
  });
});

test.describe("mobile transaction entry and end-of-day clarity", () => {
  test("Cash In asks for the recipient name on a phone and Cash Out does not", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWorker(page);
    // Entry controls are intentionally disabled until the opening cash and
    // E-cash are confirmed. Follow that workflow so the form is interactive.
    await waitForHydration(page, "text=Start Business Day");
    const startDay = page.getByRole("button", { name: "Start Business Day" });
    if (await startDay.isVisible()) {
      await startDay.click();
      await expect(startDay).toHaveCount(0);
    }
    await waitForHydration(page, "text=Quick Transaction");
    await page.getByRole("button", { name: "Quick Transaction" }).click();
    await expect(page.locator("#quick-recipient-name")).toBeVisible();
    await assertTouchTargets(page.locator('[role="radiogroup"] [role="radio"]'));

    // Owner-approved field order: phone, recipient name, network, amount,
    // optional commission, optional note. No contact-selection UI is allowed.
    const ids = await page
      .locator(
        "#quick-customer-phone, #quick-recipient-name, #quick-network-label, #quick-amount, #quick-commission, #quick-note-main"
      )
      .evaluateAll((nodes) => nodes.map((node) => node.id));
    expect(ids).toEqual([
      "quick-customer-phone",
      "quick-recipient-name",
      "quick-network-label",
      "quick-amount",
      "quick-commission",
      "quick-note-main",
    ]);
    await expect(page.getByRole("button", { name: /contacts/i })).toHaveCount(0);

    await page.locator("#quick-recipient-name").fill("Temporary Recipient");
    await page.getByRole("radio", { name: /Cash Out/ }).click();
    await expect(page.locator("#quick-recipient-name")).toHaveCount(0);

    await page.getByRole("radio", { name: /Airtime/ }).click();
    await expect(page.locator("#quick-recipient-name")).toHaveCount(0);

    await page.getByRole("radio", { name: /Cash In/ }).click();
    await expect(page.locator("#quick-recipient-name")).toBeVisible();
    await expect(page.locator("#quick-recipient-name")).toHaveValue("");
  });

  test("End-of-Day report separates recorded, additional and combined totals", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWorker(page);
    await page.goto("/worker/daily/e2e-daily-a");
    await waitForHydration(page, "text=Physical cash at close");
    await expect(page.getByText("Daily transaction totals").first()).toBeVisible();
    await expect(page.getByText("Recorded in app").first()).toBeVisible();
    await expect(page.getByText("Additional manual").first()).toBeVisible();
    await expect(page.getByText("Combined total").first()).toBeVisible();
    await assertNoPageOverflow(page);
    await page.screenshot({
      path: join(EVIDENCE_DIR, "worker-390-daily-eod.png"),
      fullPage: true,
    });
  });
});

test.describe("public pages on phones", () => {
  test("landing page is readable without sideways scrolling", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page, "text=MaaCash");
    for (const width of [360, 390, 768, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(200);
      await assertNoPageOverflow(page);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: join(EVIDENCE_DIR, "public-390-landing.png"),
      fullPage: false,
    });
  });
});
