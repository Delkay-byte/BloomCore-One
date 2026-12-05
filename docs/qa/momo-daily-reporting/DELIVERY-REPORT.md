# MaaCash MoMo daily reporting — delivery report

Worktree: `BloomCore-One-daily-reporting` (separate from the stale `BloomCore-One` checkout)
Branch: `feat/maacash-daily-reporting-improvements`
Base: `origin/main` at `2c8ad4333e6aec28ad2989dba03e6567fd64c3ef` (PR #84)
Date: 5 December 2026

## What was delivered

### 1. Previous business dates without backdating real timestamps
- The dashboard business-date picker accepts today or an earlier Ghana business date. Future dates are refused by both the form and the server action.
- `businessDate` stays the accounting date. `createdAt`, `updatedAt` and `submittedAt` remain the real event times, and the UI shows both ("Entered 05/12/2026 …", "Business date kept as recorded").
- New pure helpers in `src/lib/momo-daily-reporting.ts` parse strict `YYYY-MM-DD` values, resolve "today" in `Africa/Accra`, reject future dates, and classify a report as late when its business date precedes its creation date (Ghana time).
- Creating a second report for the same agent, tenant, branch and business date does not duplicate. The action returns `{ success: false, data: { existingId, existingStatus } }`, and the UI opens the existing draft or submitted report instead.
- A missing earlier day never blocks today. Opening balances fall back to the most recent reviewed close, or to manual entry with an explanation.

### 2. Management float adjustments, distinct from discrepancies and shortages
- New persisted fields: `openingCashAdded`, `openingFloatAdded`, `openingCashWithdrawn`, `openingFloatWithdrawn`, `openingAdjustmentReference`, `openingFloatAdjustmentNote`.
- Adjustments are per pocket (physical cash and E-cash), require a reason, and accept an optional management reference.
- Opening reconciliation is computed per pocket: `expected = prior close + additions − withdrawals`. A per-pocket difference of GH₵1 or more is material.
- The UI now shows a "Management float adjustment (optional)" fieldset and an "Opening reconciliation breakdown" (previous close, added, collected, expected, actual, unexplained remainder), and states that a documented adjustment is not a shortage.
- Adjustment notes and the opening-discrepancy explanation remain separate fields, with separate validation messages. The UI explicitly says the adjustment reason is not the opening explanation and not the closing shortage explanation.
- Closing shortage explanation remains independent: the submit path still requires it for a shortage, and the text now says the counted figures stay as entered and only an administrator can correct a submitted figure.
- The old `additionalCashReceived` / `additionalMomoFloat` fields remain forced to 0 and are not repurposed.

### 3. Late historical entries reconcile instead of rewriting newer reports
- On submit, a late report is compared with the opening of the next later business date that already has a report.
- Differences are stored in the new append-only `DailyAccountReconciliationFlag` table (`difference`, `status`, `note`, timestamps). The affected newer report's figures are never modified and no artificial shortage or surplus is created.
- The affected report shows "Reconciliation with a later-entered day" with the source business date, difference, status, and the explicit statement that its submitted figures are unchanged.
- Management can resolve a flag with a note through `resolveDailyAccountReconciliationFlag`; resolution does not edit the report.
- The dashboard has a "Daily reconciliation history" panel listing business date, status, float adjustments, late-entry indicators and open reconciliation flags.
- The admin reports page embeds `DailyReportingControls` with summary counts, missing-date detection, flag filters and resolution.

### 4. Audit trail
`daily-account.actions.ts` records audit events for historical create, draft save, draft resume, submit, float adjustments, opening explanation, closing shortage explanation, reconciliation flag creation, resolution and refused submissions/duplicates. No real timestamps are backdated.

## Files

Modified:
- `prisma/schema.prisma`, `prisma/schema-pg.prisma`
- `src/lib/actions/daily-account.actions.ts`
- `src/lib/opening-balance.ts`, `src/lib/validations.ts`
- `src/app/worker/(workspace)/dashboard/page.tsx`, `WorkerDashboardClient.tsx`
- `src/app/worker/daily/[id]/page.tsx`
- `src/app/admin/(workspace)/reports/page.tsx`
- `tests/setup.ts`

Added:
- `src/lib/momo-daily-reporting.ts`
- `src/components/momo/DailyReportingTimeline.tsx`
- `src/components/momo/DailyReportingControls.tsx`
- `prisma/migrations/20270120_momo_daily_reporting_controls/migration.sql` (additive PostgreSQL migration)
- `tests/momo-daily-reporting-improvements.test.ts` (22 tests)
- `docs/qa/momo-daily-reporting/` (this report, screenshots, `qa-result.json`, Playwright run scripts are kept in the system temp folder)

## Verification

| Check | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| Targeted ESLint on changed files | exit 0 |
| `npm run build` | exit 0 |
| New suite `tests/momo-daily-reporting-improvements.test.ts` | 22 passed |
| Existing regression batch (7 files: opening explanation, draft durability, reconciliation, two-day reconciliation, momo, momo ledger, financial definitions) | 85 passed |
| Full `npm test` | 196 files, 2265 tests passed, exit 0 (632 s) |

The build, typecheck and lint were run before the final browser QA; no application source changed afterwards, only QA seed data and screenshots.

### Browser QA

Environment: production build (`next start`) on `http://127.0.0.1:3100` against the prepared E2E SQLite database (`scripts/prepare-e2e.mjs`), signed in as `e2e-worker@test.local` (MoMo Agent, tenant E2E-A, branch E2E Accra). Automated with the project's Playwright Chromium; `qa-result.json` records the run.

Exercised end to end:
1. Opened 3 Dec 2026 as a late business date, entered figures, saved a draft, reloaded the page and confirmed the server-restored figures, then submitted it.
2. Opened the still older 2 Dec 2026 late, recorded a GH₵700 closing shortage with the shortage explanation, and submitted it.
3. Confirmed the already-submitted 3 Dec report showed the late-entry reconciliation alert (difference +GH₵200.00, status Open) while its figures stayed unchanged.
4. Opened today (5 Dec), recorded a GH₵100 management physical-cash addition with reason and reference, confirmed the breakdown/“documented management adjustment explains the opening position” state, and submitted.
5. Left 1 Dec as a draft to review the responsive layout.
6. A separate 30 Nov draft records a GH₵500 management release with zero unexplained difference; screenshot 06 was taken from that clean state.

| Viewport | Dashboard | Daily form | Horizontal overflow | Console / page errors |
|---|---|---|---|---|
| 1280×900 | screenshots 01, 09 | 02, 03, 06 | none | none |
| 360×780 | 07-dashboard-360.png | 08-daily-360.png | none (360 = 360) | none |
| 390×844 | 07-dashboard-390.png | 08-daily-390.png | none (390 = 390) | none |
| 430×932 | 07-dashboard-430.png | 08-daily-430.png | none (430 = 430) | none |

Screenshots in this folder:
- `01-dashboard-desktop.png` — business-date selector and empty state at 1280.
- `02-late-draft-desktop.png` — late draft with entered figures.
- `03-late-draft-reloaded.png` — figures restored after reload.
- `05-reconciliation-alert.png` — affected 3 Dec report with the late-entry alert and unchanged figures.
- `06-float-adjustment-desktop.png` — management float adjustment and opening breakdown with zero unexplained difference.
- `09-dashboard-timeline-desktop.png` — final dashboard with recent reports, submitted 5 Dec, late badges and reconciliation history.
- `07-dashboard-{360,390,430}.png`, `08-daily-{360,390,430}.png` — mobile layouts.

## Not done / limitations
- No commit, push, PR, staging migration or Render deployment was performed. `AGENTS.md` requires explicit owner approval for push/merge/deploy, and the additive migration has not been run against PostgreSQL staging.
- Browser QA used the E2E SQLite database and seeded tenant; it did not test a real production tenant or concurrent submissions.
- The dashboard's recent-report card still uses the pre-existing wording "Short GH₵… · explanation required" for any shortage, including submitted reports whose explanation was supplied. That label predates this work and was not changed.
