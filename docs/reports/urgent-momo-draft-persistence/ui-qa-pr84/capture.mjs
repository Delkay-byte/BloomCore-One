import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const BASE = "http://localhost:3107";
const OUT = path.resolve("docs/reports/urgent-momo-draft-persistence/ui-qa-pr84/screenshots");
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: "desktop-1280", width: 1280, height: 900 },
  { name: "mobile-360", width: 360, height: 780 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "mobile-430", width: 430, height: 932 },
];

const LONG_OPENING =
  "Opening cash and E-cash were counted with the branch manager at the start of the shift; " +
  "the prior close was reviewed but the float was topped up from the reserve before opening, " +
  "so this difference is intentional and is supported by the signed float movement note held in the branch file.";
const LONG_CLOSING =
  "The counted closing cash is short after two customer reversals at the close. The receipts were " +
  "checked against the operator record and the remaining difference is being followed up with the " +
  "supervisor; no money has been written off and no figure has been changed to hide the shortage.";

async function login(page) {
  await page.goto(`${BASE}/login`);
  await page.getByText("MoMo Agent", { exact: false }).first().waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: /MoMo Agent/ }).click();
  await page.locator("#identifier").waitFor({ timeout: 60000 });
  await page.locator("#identifier").fill("e2e-worker@test.local");
  await page.locator("#password").fill("E2ePass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await page.waitForURL(/\/worker\/(dashboard|first-login)/, { timeout: 30000 });
  await page.waitForTimeout(700);
}

async function openReport(page) {
  await page.goto(`${BASE}/worker/daily/e2e-daily-draft`);
  await page.locator("#opening-cash").waitFor({ timeout: 60000 });
  await page.waitForTimeout(900);
}

async function fillValues(page) {
  await page.locator("#opening-cash").fill("999999.99");
  await page.locator("#opening-float").fill("888888.88");
  await page.locator("#closing-cash").fill("100.25");
  await page.locator("#closing-float").fill("50.10");
  await page.locator("#commission").fill("12.34");
  await page.locator("#debts-collected").fill("5.67");
  await page.locator("#opening-adjustment-reason").fill(LONG_OPENING);
  await page.locator("#reconciliation-note").fill(LONG_CLOSING);
  await page.waitForTimeout(900);
}

async function measure(page) {
  return page.evaluate(() => {
    const ids = [
      "opening-cash",
      "opening-float",
      "opening-adjustment-reason",
      "reconciliation-note",
    ];
    const boxes = {};
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      boxes[id] = {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
        scrollW: el.scrollWidth,
        clientW: el.clientWidth,
      };
    }
    const buttons = Array.from(document.querySelectorAll("button")).map((b) => {
      const r = b.getBoundingClientRect();
      return { text: (b.innerText || "").trim().slice(0, 40), x: Math.round(r.x), w: Math.round(r.width) };
    });
    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
      boxes,
      buttons,
      openingRequired: document.body.innerText.includes("required to submit"),
      shortageLabel: document.body.innerText.includes("Closing shortage explanation"),
      openingHelp: document.body.innerText.includes("It is not the shortage explanation"),
      closingHelp: document.body.innerText.includes("It is not the opening balance explanation"),
      previousClose: document.body.innerText.includes("Previous close ("),
      todayOpening: document.body.innerText.includes("Today’s opening (cash + E-cash)"),
      difference: document.body.innerText.includes("Difference"),
      currencyGlyph: document.body.innerText.includes("GH₵") || document.body.innerText.includes("¢"),
    };
  });
}

const results = [];
const browser = await chromium.launch();
try {
  for (const v of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: v.width, height: v.height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 300));
    });
    await login(page);
    await openReport(page);
    await fillValues(page);
    await page.getByRole("button", { name: "Save as Draft" }).click();
    await page.getByText(/Draft saved successfully\. Last saved at/).first().waitFor({ timeout: 30000 });
    await openReport(page);

    const metrics = await measure(page);
    await page.screenshot({ path: path.join(OUT, `${v.name}-populated.png`), fullPage: true });
    await page.screenshot({ path: path.join(OUT, `${v.name}-viewport.png`), fullPage: false });

    // Error and focus state: remove both explanations, open the review modal,
    // then confirm so the validation refusal and its focus move are real.
    await page.locator("#opening-adjustment-reason").fill("");
    await page.getByRole("button", { name: "Review and submit" }).click();
    await page.getByRole("button", { name: "Submit account" }).click();
    await page.waitForTimeout(900);
    const focus = await page.evaluate(() => ({
      id: document.activeElement?.id ?? "",
      tag: document.activeElement?.tagName ?? "",
      outline: document.activeElement ? getComputedStyle(document.activeElement).outlineWidth : "",
      shadow: document.activeElement ? getComputedStyle(document.activeElement).boxShadow : "",
      errorText: document.body.innerText.includes("Add at least 10 characters explaining the difference"),
      draftHint: document.body.innerText.includes("You can save this draft now"),
    }));
    await page.screenshot({ path: path.join(OUT, `${v.name}-error-focus.png`), fullPage: true });

    results.push({ ...v, metrics, focus, consoleErrors });
    await context.close();
  }
} finally {
  await browser.close();
}
writeFileSync(path.join(OUT, "metrics.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
