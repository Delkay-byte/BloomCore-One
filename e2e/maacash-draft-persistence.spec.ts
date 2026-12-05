import { expect, test } from "@playwright/test";
import {
  PASSWORD,
  loginAdmin,
  loginWorker,
  waitForHydration,
} from "./helpers";

/**
 * Regression coverage for the draft lifecycle.
 *
 * These tests run against the isolated E2E database and the real UI. They do
 * not submit a financial record unless a test explicitly asks for it.
 */

const DRAFT_ID = "e2e-daily-draft";

async function openDraft(page: import("@playwright/test").Page, id = DRAFT_ID) {
  await page.goto(`/worker/daily/${id}`);
  await waitForHydration(page, "#opening-cash");
}

async function fillMoney(page: import("@playwright/test").Page, selector: string, value: string) {
  await page.locator(selector).fill(value);
}

async function fillCompleteDraft(page: import("@playwright/test").Page) {
  // The seeded day's opening differs from the last recorded close. The
  // explanation is required before *submission*; saving the draft never
  // depends on it. Supplying it here keeps the rest of this test focused on
  // round-tripping a complete day.
  await page
    .locator("#opening-adjustment-reason")
    .fill("Opening cash re-counted at the start of the shift; prior close reviewed.");
  await fillMoney(page, "#opening-cash", "77.25");
  await fillMoney(page, "#opening-float", "123.50");
  await fillMoney(page, "#commission", "1.75");
  await fillMoney(page, "#debts-collected", "10.00");
  await fillMoney(page, "#closing-cash", "100.50");
  await fillMoney(page, "#closing-float", "50.25");
  await page.locator("#reconciliation-note").fill(
    "Short by GH₵0.50 — customer paid with a torn note. Follow up tomorrow."
  );

  await page.getByRole("button", { name: "+ Add Expense" }).click();
  await page.locator("#expense-desc-0").fill("Transport — “trotro”");
  await page.locator("#expense-amount-0").fill("5.50");
  await page.getByRole("button", { name: "+ Add Expense" }).click();
  await page.locator("#expense-desc-1").fill("Data & airtime, shop");
  await page.locator("#expense-amount-1").fill("12.25");
  await expect(page.getByText("Total Expenses", { exact: true })).toBeVisible();
}

test.describe("draft persistence", () => {
  test("server draft restores every field after leaving and returning", async ({ page }) => {
    await loginWorker(page);
    await openDraft(page);
    await fillCompleteDraft(page);

    await page.getByRole("button", { name: "Save as Draft" }).click();
    // The in-page confirmation is the server's: it ends with "Last saved at" and a
    // period. The local autosave indicator uses "· last saved at … on this
    // device." and must never be accepted as proof of a server write.
    await expect(
      page.getByText(/Draft saved successfully\. Last saved at/).first()
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/We couldn't save your draft/)).toHaveCount(0);

    // Leave the page entirely, as a user would at the end of a shift.
    await page.goto("/worker/dashboard");
    await openDraft(page);

    await expect(page.locator("#opening-cash")).toHaveValue("77.25");
    await expect(page.locator("#opening-float")).toHaveValue("123.5");
    await expect(page.locator("#commission")).toHaveValue("1.75");
    await expect(page.locator("#debts-collected")).toHaveValue("10");
    await expect(page.locator("#closing-cash")).toHaveValue("100.5");
    await expect(page.locator("#closing-float")).toHaveValue("50.25");
    await expect(page.locator("#reconciliation-note")).toHaveValue(
      /torn note/
    );
    await expect(page.locator("#expense-desc-0")).toHaveValue(/Transport/);
    await expect(page.locator("#expense-amount-0")).toHaveValue("5.5");
    await expect(page.locator("#expense-desc-1")).toHaveValue(/Data/);
    await expect(page.locator("#expense-amount-1")).toHaveValue("12.25");

    // Re-saving updates the same draft, not a duplicate record.
    await fillMoney(page, "#debts-collected", "6.00");
    await page.getByRole("button", { name: "Save as Draft" }).click();
    await expect(
      page.getByText(/Draft saved successfully\. Last saved at/).first()
    ).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await waitForHydration(page, "#opening-cash");
    await expect(page.locator("#debts-collected")).toHaveValue("6");
  });

  test("unsaved input survives a refresh through the scoped local draft", async ({ page }) => {
    await loginWorker(page);
    await openDraft(page);

    await fillMoney(page, "#opening-cash", "88.88");
    await fillMoney(page, "#opening-float", "44.44");
    await page.locator("#reconciliation-note").fill("Local draft survives a refresh.");

    // No Save draft click: the autosave indicator must confirm the local write.
    await expect(page.getByText(/Draft saved successfully/).first()).toBeVisible({
      timeout: 30_000,
    });

    await page.reload();
    await waitForHydration(page, "#opening-cash");
    await expect(page.locator("#opening-cash")).toHaveValue("88.88");
    await expect(page.locator("#opening-float")).toHaveValue("44.44");
    await expect(page.locator("#reconciliation-note")).toHaveValue(/Local draft/);
  });

  test("a rejected server save reports an error, keeps the values and retries", async ({ page }) => {
    await loginWorker(page);
    await openDraft(page);
    // A negative counted figure is rejected by the server, so this exercises the
    // real failure path instead of a simulated network fault and proves the
    // guarantee the UI makes.
    await fillMoney(page, "#opening-cash", "55.55");
    await fillMoney(page, "#debts-collected", "-5");

    await page.getByRole("button", { name: "Save as Draft" }).click();
    const failure = page.getByText(/We couldn't save your draft/).first();
    await expect(failure).toBeVisible({ timeout: 30_000 });

    // The values stay on the page and the control stays usable.
    await expect(page.locator("#opening-cash")).toHaveValue("55.55");
    await expect(page.getByRole("button", { name: "Save as Draft" })).toBeEnabled();

    // Fixing the actual problem and saving again succeeds.
    await fillMoney(page, "#debts-collected", "0");
    await page
      .locator("#opening-adjustment-reason")
      .fill("Opening cash re-counted at the start of the shift; prior close reviewed.");
    await page.getByRole("button", { name: "Save as Draft" }).click();
    await expect(
      page.getByText(/Draft saved successfully\. Last saved at/).first()
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("#opening-cash")).toHaveValue("55.55");
    // The inline failure banner and its retry control are gone. The raised toast
    // may still be on screen, so the assertion targets the banner's own control.
    await expect(page.getByRole("button", { name: /Retry save/ })).toHaveCount(0);
  });

  test("rapid edits persist the latest value, not an older request", async ({ page }) => {
    await loginWorker(page);
    await openDraft(page);

    await fillMoney(page, "#debts-collected", "1");
    await fillMoney(page, "#debts-collected", "2");
    await fillMoney(page, "#debts-collected", "3");
    await page.waitForTimeout(1_500);

    await page.getByRole("button", { name: "Save as Draft" }).click();
    await expect(page.getByText(/Draft saved successfully/).first()).toBeVisible({
      timeout: 30_000,
    });

    await page.reload();
    await waitForHydration(page, "#opening-cash");
    await expect(page.locator("#debts-collected")).toHaveValue("3");
  });

  test("a draft cannot be opened from another tenant", async ({ page }) => {
    await loginAdmin(page, "e2e-admin-b@test.local");
    await page.goto("/admin/reports/e2e-daily-draft");
    await expect(page.getByText(/Report not found/i)).toBeVisible({ timeout: 30_000 });
  });

  test("a MoMo-only administrator can save and restore a create-form draft", async ({ page }) => {
    await page.goto("/admin/login");
    await waitForHydration(page, "#email");
    await page.locator("#email").fill("e2e-admin-c@test.local");
    await page.locator("#password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign In" }).click();
    await page.waitForURL(/\/admin\/dashboard/, { timeout: 30_000 });

    await page.goto("/admin/workers");
    await waitForHydration(page, "text=Workers");
    await page.getByRole("button", { name: /Add Worker/ }).click();

    await page.locator('[name="fullName"]').fill("Draft Worker");
    await page.locator('[name="email"]').fill("draft.worker@test.local");
    await page.locator('[name="phone"]').fill("+233200000777");
    // Let the debounced write that contains all three fields complete.
    await page.waitForTimeout(1_200);

    await expect(page.getByText(/Draft saved successfully/).first()).toBeVisible({
      timeout: 30_000,
    });

    await page.reload();
    await waitForHydration(page, "text=Workers");
    await page.getByRole("button", { name: /Add Worker/ }).click();

    await expect(page.locator('[name="fullName"]')).toHaveValue("Draft Worker");
    await expect(page.locator('[name="email"]')).toHaveValue("draft.worker@test.local");
    await expect(page.locator('[name="phone"]')).toHaveValue("+233200000777");
  });

  test("saves an incomplete day before the explanations are known", async ({ page }) => {
    await loginWorker(page);
    await openDraft(page);

    // Save as Draft must store an incomplete day: no opening explanation and a
    // close that is not yet explained. This is the request agents make that
    // used to be refused, leaving an apparently empty draft behind.
    await fillMoney(page, "#opening-cash", "41.00");
    await fillMoney(page, "#opening-float", "9.00");
    await fillMoney(page, "#closing-cash", "50.00");
    await fillMoney(page, "#closing-float", "0.00");

    await expect(page.getByRole("button", { name: "Save as Draft" })).toBeEnabled();
    await page.getByRole("button", { name: "Save as Draft" }).click();
    await expect(
      page.getByText(/Draft saved successfully\. Last saved at/).first()
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/We couldn't save your draft/)).toHaveCount(0);

    // Leave and come back: only a committed server record can restore these.
    await page.goto("/worker/dashboard");
    await openDraft(page);
    await expect(page.locator("#opening-cash")).toHaveValue("41");
    await expect(page.locator("#opening-float")).toHaveValue("9");
    await expect(page.locator("#closing-cash")).toHaveValue("50");

    // Each explanation field states which rule it answers, so the opening
    // requirement cannot be mistaken for the closing shortage one.
    //
    // The same sentence also appears inside the optional management float
    // adjustment disclosure, which is collapsed when no adjustment exists.
    // Assert the opening field's own help text so the check is about the
    // visible explanation and does not depend on that disclosure being open.
    await expect(
      page.getByText(/Opening balance discrepancy explanation/)
    ).toBeVisible();
    const openingExplanationHelp = page.locator("#opening-adjustment-help");
    await expect(openingExplanationHelp).toBeVisible();
    await expect(openingExplanationHelp).toContainText(
      /is not the closing shortage explanation/i
    );
    await expect(
      page.getByText(/It is not the opening balance explanation/)
    ).toBeVisible();

    // A shortage makes the closing explanation required, with its own label and
    // its own message. The refusal does not touch the entered figures.
    await fillMoney(page, "#closing-cash", "0");
    await expect(
      page.getByText(/Closing shortage explanation \(required\)/)
    ).toBeVisible();
    // The seeded draft is shared with earlier tests that saved a closing note,
    // so clear it: the closing explanation is the rule under test here.
    await page.locator("#reconciliation-note").fill("");
    await page.getByRole("button", { name: "Review and submit" }).click();
    await expect(
      page
        .getByText(/Explain the shortage in the reconciliation section before submitting\./)
        .first()
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("#opening-cash")).toHaveValue("41");
  });

  test("moves focus to the opening explanation after a refused submit", async ({ page }) => {
    await loginWorker(page);
    await openDraft(page);

    // A material opening difference with no explanation blocks submission.
    await fillMoney(page, "#opening-cash", "41.00");
    await fillMoney(page, "#opening-float", "9.00");
    await fillMoney(page, "#closing-cash", "100.00");
    await fillMoney(page, "#closing-float", "100.00");
    await page.locator("#opening-adjustment-reason").fill("");

    await page.getByRole("button", { name: "Review and submit" }).click();
    await page.getByRole("button", { name: "Submit account" }).click();

    await expect(
      page.getByText(/Add at least 10 characters explaining the difference/).first()
    ).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // The modal's focus restoration must not win over the field-level error.
    await expect(page.locator("#opening-adjustment-reason")).toBeFocused();
    await expect(page.locator("#opening-cash")).toHaveValue("41.00");
  });

  test("saved figures survive a fresh browser context with no local draft", async ({ browser }) => {
    const baseURL = test.info().project.use.baseURL;
    const first = await browser.newContext({ baseURL });
    const page = await first.newPage();
    await loginWorker(page);
    await openDraft(page);
    await fillCompleteDraft(page);
    await page.getByRole("button", { name: "Save as Draft" }).click();
    await expect(
      page.getByText(/Draft saved successfully\. Last saved at/).first()
    ).toBeVisible({ timeout: 30_000 });
    await first.close();

    // A new browser session has no sessionStorage and no IndexedDB draft for
    // this account. Only the committed server record can restore the figures.
    const second = await browser.newContext({ baseURL });
    const resumed = await second.newPage();
    await loginWorker(resumed);
    await openDraft(resumed);
    await expect(resumed.locator("#opening-cash")).toHaveValue("77.25");
    await expect(resumed.locator("#opening-float")).toHaveValue("123.5");
    await expect(resumed.locator("#commission")).toHaveValue("1.75");
    await expect(resumed.locator("#closing-cash")).toHaveValue("100.5");
    await expect(resumed.locator("#expense-amount-0")).toHaveValue("5.5");
    await second.close();
  });
});
