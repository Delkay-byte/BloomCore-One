import { expect, type Page } from "@playwright/test";
import { test } from "@playwright/test";
import {
  loginWorker,
  pageJson,
  waitForHydration,
} from "./helpers";

/**
 * MoMo acceptance.
 *
 * Covers the reported failure surface (`/api/auth/me?module=momo`), the
 * server-resolved worker workspace, and all three reconciliation outcomes. The
 * tests run against the isolated E2E database only.
 */

async function openDailyAccount(page: Page, id: string) {
  await page.goto(`/worker/daily/${id}`);
  await waitForHydration(page, "#opening-cash");
}

async function fillMoney(page: Page, id: string, value: number) {
  await page.locator(id).fill(String(value));
}

async function submitFromReview(page: Page) {
  await page.getByRole("button", { name: "Review and submit" }).click();
  const dialog = page.getByRole("dialog", { name: "Submit today's account?" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function expectSubmitted(page: Page) {
  await expect(
    page.getByRole("dialog", { name: "Account submitted" })
  ).toBeVisible({ timeout: 30_000 });
  await page.waitForURL(/\/worker\/dashboard/, { timeout: 30_000 });
}

test.describe("MoMo worker workspace", () => {
  test("resolves the worker session on the server and keeps auth responses uncached", async ({
    page,
    context,
  }) => {
    const meRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/auth/me")) meRequests.push(request.url());
    });

    await loginWorker(page);

    // First paint is server-resolved: the agent and assigned branch are on
    // screen without waiting for a client auth lookup.
    await expect(
      page.getByRole("heading", { name: /E2E MoMo Agent/ })
    ).toBeVisible();
    await expect(page.getByText("E2E Accra Branch").first()).toBeVisible();

    // The workspace shell itself must never depend on a client identity lookup.
    // Blocking the endpoint and reloading proves the first paint is rendered
    // from the server session rather than fetched by the workspace.
    const reported = meRequests.length;
    await page.route("**/api/auth/me**", (route) => route.abort());
    await page.reload();
    await expect(
      page.getByRole("heading", { name: /E2E MoMo Agent/ })
    ).toBeVisible();
    await expect(page.getByText("E2E Accra Branch").first()).toBeVisible();
    await page.unroute("**/api/auth/me**");

    // Identity is also read by the offline safety net on mount: the silent
    // offline preparation check and the tab/module session reconcile. Those are
    // separate, bounded, best-effort reads, never a retry storm, so this guards
    // against a runaway loop rather than asserting an exact count.
    expect(reported).toBeLessThanOrEqual(3);

    const me = await pageJson<{
      userId: string;
      role: string;
      modules?: string[];
      locationId?: string;
      tenant?: { id: string; momoEnabled: boolean };
    }>(page, "/api/auth/me?module=momo");
    expect(me.userId).toBe("e2e-worker-user");
    expect(me.role).toBe("worker");
    expect(me.modules).toContain("momo");
    expect(me.locationId).toBe("e2e-location-a");
    expect(me.tenant?.id).toBe("e2e-tenant-a");
    expect(me.tenant?.momoEnabled).toBe(true);

    const cacheControl = await page.evaluate(async () => {
      const response = await fetch("/api/auth/me?module=momo", {
        cache: "no-store",
      });
      return response.headers.get("cache-control");
    });
    expect(cacheControl).toContain("no-store");

    // The same URL in a fresh tab carries no credential.
    const fresh = await context.newPage();
    await fresh.goto("/api/auth/me?module=momo");
    await expect(fresh.getByText("Not authenticated")).toBeVisible();

    // A worker tab cannot read another module's identity.
    for (const otherModule of ["admin", "susu", "customer"]) {
      const other = await pageJson<{ error?: string }>(
        page,
        `/api/auth/me?module=${otherModule}`
      );
      expect(other.error).toBe("Not authenticated");
    }

    // Refresh keeps the same tab-scoped identity.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: /E2E MoMo Agent/ })
    ).toBeVisible();
    expect(
      (await pageJson<{ userId: string }>(page, "/api/auth/me?module=momo"))
        .userId
    ).toBe("e2e-worker-user");
  });

  test("opens today's account and submits a balanced reconciliation", async ({
    page,
  }) => {
    await loginWorker(page);

    // Step 1 is now the explicit Start Business Day confirmation. The seeded
    // prior close for this location is GH₵125 cash / GH₵280 E-cash, so those
    // counted amounts are entered unchanged; a material difference would
    // require a reason and is not what this test exercises.
    const startDay = page.getByRole("button", { name: "Start Business Day" });
    if (await startDay.isVisible().catch(() => false)) {
      await fillMoney(page, "#start-opening-cash", 125);
      await fillMoney(page, "#start-opening-float", 280);
      if (await page.locator("#start-cash-reason").isVisible().catch(() => false)) {
        await page.locator("#start-cash-reason").selectOption({ index: 1 });
      }
      if (await page.locator("#start-float-reason").isVisible().catch(() => false)) {
        await page.locator("#start-float-reason").selectOption({ index: 1 });
      }
      await startDay.click();
    }
    await page
      .getByRole("link", { name: /Open end-of-day|Continue account/ })
      .first()
      .click();
    await page.waitForURL(/\/worker\/daily\//, { timeout: 30_000 });
    await waitForHydration(page, "#opening-cash");

    await fillMoney(page, "#opening-cash", 125);
    await fillMoney(page, "#opening-float", 280);
    await fillMoney(page, "#closing-cash", 405);
    await fillMoney(page, "#closing-float", 0);

    // A seeded prior close can make this opening material. The control requires
    // an explanation before saving; supply one so the reconciliation itself is
    // what the test exercises.
    const openingReason = page.locator("#opening-adjustment-reason");
    if (await openingReason.isVisible().catch(() => false)) {
      await openingReason.fill(
        "Opening float reset for the E2E acceptance run; prior close reviewed."
      );
    }

    await expect(page.getByText("BALANCED", { exact: true }).first()).toBeVisible();

    const dialog = await submitFromReview(page);
    await expect(dialog.getByText("BALANCED", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Submit account" }).click();
    await expectSubmitted(page);

    await expect(
      page.getByText("This day has been submitted. Your administrator can now review it.")
    ).toBeVisible();
  });

  test("submits a positive difference without forcing a balance", async ({
    page,
  }) => {
    await loginWorker(page);
    await openDailyAccount(page, "e2e-daily-positive");

    await fillMoney(page, "#opening-cash", 100);
    await fillMoney(page, "#opening-float", 500);
    await fillMoney(page, "#closing-cash", 650);
    await fillMoney(page, "#closing-float", 0);

    await expect(page.getByText("POSITIVE SURPLUS").first()).toBeVisible();
    const dialog = await submitFromReview(page);
    await expect(
      dialog.getByText("POSITIVE SURPLUS", { exact: true })
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Submit account" }).click();
    await expectSubmitted(page);
  });

  test("blocks a shortage submission until the worker explains it", async ({
    page,
  }) => {
    await loginWorker(page);
    await openDailyAccount(page, "e2e-daily-shortage");

    await fillMoney(page, "#opening-cash", 100);
    await fillMoney(page, "#opening-float", 500);
    await fillMoney(page, "#closing-cash", 550);
    await fillMoney(page, "#closing-float", 0);

    await expect(
      page.getByText("SHORTAGE — INVESTIGATION REQUIRED").first()
    ).toBeVisible();

    const dialog = await submitFromReview(page);
    await expect(
      dialog.getByText("Explain the shortage in the reconciliation section before submitting.")
    ).toBeVisible();
    let submit = dialog.getByRole("button", { name: "Submit account" });
    await expect(submit).toBeDisabled();

    // Close the review without submitting and record the explanations in the
    // sections the server actually validates.
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();

    // The counted figures stay exactly as entered.
    await expect(page.locator("#closing-cash")).toHaveValue("550");
    await page
      .locator("#reconciliation-note")
      .fill("Cash removed for an unrecorded supplier payment; receipt pending.");

    // The opening balance differs from the last recorded close, so the server
    // also requires the opening-balance explanation. That is a genuine
    // accountability requirement, so the test supplies it instead of the
    // application being relaxed.
    const openingReason = page.locator("#opening-adjustment-reason");
    if (await openingReason.isVisible().catch(() => false)) {
      await openingReason.fill(
        "Opening cash re-counted before trading; prior close reviewed with the administrator."
      );
    }

    const confirmed = await submitFromReview(page);
    submit = confirmed.getByRole("button", { name: "Submit account" });
    await expect(submit).toBeEnabled();
    await submit.click();
    await expectSubmitted(page);

    await expect(
      page.getByText(/Short .*explanation required/).first()
    ).toBeVisible();
  });

  test("persists a draft across a refresh", async ({ page }) => {
    await loginWorker(page);
    await page.goto("/worker/dashboard");
    await waitForHydration(page, "text=Recent reports");

    // Use a dedicated seeded draft and save without submitting.
    await openDailyAccount(page, "e2e-daily-draft");
    await fillMoney(page, "#opening-cash", 77);
    await fillMoney(page, "#opening-float", 123);
    await page.getByRole("button", { name: "Save as Draft" }).click();
    await expect(page.getByText(/Draft saved successfully/).first()).toBeVisible();

    await page.reload();
    await waitForHydration(page, "#opening-cash");
    await expect(page.locator("#opening-cash")).toHaveValue("77");
    await expect(page.locator("#opening-float")).toHaveValue("123");
  });
});
