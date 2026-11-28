import { expect, test } from "@playwright/test";

/**
 * Public Platform Super Admin recovery screens. Uses no real operator account
 * and requests recovery only for an address that cannot exist.
 */
test.describe("platform recovery security screens", () => {
  test("platform login exposes the recovery entry point", async ({ page }) => {
    await page.goto("/platform/login");
    const link = page.getByRole("link", { name: "Forgot password?" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/platform/forgot-password");
    await link.click();
    await expect(page).toHaveURL(/\/platform\/forgot-password$/);
    await expect(
      page.getByRole("heading", { name: "Forgot platform password?" })
    ).toBeVisible();
  });

  test("unknown address returns the same generic confirmation", async ({ page }) => {
    await page.goto("/platform/forgot-password");
    await page.locator("#recovery-email").fill("nobody-platform-test@example.com");
    await page.getByRole("button", { name: "Send recovery instructions" }).click();
    await expect(page.getByText("Check the registered inbox")).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      page.getByText(/If an eligible platform administrator account matches/i)
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Return to Platform Sign In" })).toBeVisible();
  });

  test("reset screen without a token asks for a new link", async ({ page }) => {
    await page.goto("/platform/reset-password");
    await expect(page.getByRole("alert").first()).toContainText(
      "This recovery link is incomplete."
    );
    await expect(
      page.getByRole("link", { name: "Request a new recovery link" })
    ).toBeVisible();
  });
});
