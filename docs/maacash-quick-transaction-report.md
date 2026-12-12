# MaaCash — Location Code Automation, Quick Transaction & Test Account Access

**Branch:** `feat/maacash-quick-transaction`
**Commit:** `e3bd957c040931a57822103544ddb47930a11e46`
**Base:** `origin/main` @ `d586a19`
**Status:** Implemented, tested, committed. **Not pushed, not merged, not deployed** — awaiting approval.

---

## 1. Location code generation

### What was wrong

`origin/main` had **no automatic code generation at all**. `createLocation` read a
`code` field straight out of the `FormData`, validated it against
`locationSchema`, and rejected duplicates with a manual check. The
administrator typed the code. `updateLocation` accepted a posted `code` and
wrote it, so a code could be edited after issue.

> Work that existed in unmerged PRs #75/#76/#78 was several hundred commits
> stale against `main` and was deliberately **not** inherited. This
> implementation was built fresh from `origin/main` in an isolated worktree.

### What changed

| File | Change |
|---|---|
| `src/lib/location-code.ts` | **New.** Generator + validator + collision detection |
| `src/lib/validations.ts` | `locationSchema` → `locationDetailsSchema` (code removed); added `locationCodeSchema` |
| `src/lib/actions/location.actions.ts` | Server allocation + immutable update |
| `src/components/LocationCode.tsx` | **New.** Display + copy component |
| `src/app/admin/(workspace)/locations/page.tsx` | No code input; confirmation card |
| `src/app/admin/(workspace)/locations/[id]/page.tsx` | Read-only code in header and edit form |

- Format `LOC-` + 6 characters from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` —
  `0`, `O`, `1`, `I` excluded because they are misread aloud and when
  hand-copied.
- Randomness from `node:crypto` `randomInt` (CSPRNG), not `Math.random`.
- **Uniqueness is enforced at the database level** by the existing
  `@@unique([tenantId, code])` constraint. The in-code pre-check is only a
  fast path; a concurrent insert is caught by the constraint and retried with
  a fresh candidate (8 attempts). A collision is never shown to the user.
- Code is generated **inside the create transaction** — a location cannot exist
  without its code.
- `createLocation` **never reads a posted code**. `updateLocation` has no
  code field in its payload at all, so a code is structurally unchangeable.
- Existing codes are never regenerated (verified: `ACC-QA` unchanged in QA).
- Admin nav is tenant-scoped, so one tenant cannot observe another's codes.

**Visible result:** after creation a confirmation card shows the code with a
copy button and an "Open location" link; the code also appears in the
locations table and on the detail page.

---

## 2. Quick Transaction button and panel

`src/components/momo/QuickTransactionPanel.tsx` (**new**),
`src/lib/actions/quick-transaction.actions.ts` (**new**).

- A separate **"+ Quick Transaction"** button sits at the top of the MoMo agent
  dashboard, above and visually distinct from the End-of-Day Report card.
- Clicking it expands a compact panel in place. The agent never navigates
  away and never opens the daily report.
- Supports **Cash In**, **Cash Out** and **Airtime Sale** (network chips MTN /
  Telecel / AT / Other).
- Collects: type, network, amount, date/time (Ghana business-date rules),
  auto-generated internal reference (`QT-YYMMDD-XXXX`, with a **New** button to
  regenerate), optional provider reference and note.
- **Optional fields are never compulsory.** Details collapse behind
  "More details (optional)".
- After saving: green confirmation ("Cash In of GH₵250.00 saved"), form
  **resets**, the panel **stays open** for the next customer, and a "Next
  customer" button is provided.
- **Duplicate submissions are rejected safely** — a unique idempotency key per
  attempt plus a server-side uniqueness constraint. Verified in the browser:
  a double-click on Save produced **exactly one** GH₵35.00 row.
- **Mobile-first:** verified at 390 px and 360 px with no horizontal overflow,
  no clipped inputs, no overlapping labels; the numeric keypad is used for
  amounts and browser spin arrows are suppressed.

---

## 3. How Quick Transaction connects to the End-of-Day Report

The two are deliberately **not merged** and neither is compulsory.

- Quick Transaction writes to the same `MomoTransaction` ledger the existing
  reconciliation logic already reads, through the existing audited writer.
  Every entry is bound to **tenant, location, agent, business date, type and
  financial account** server-side.
- Inside the End-of-Day Report, the old entry form was replaced by a
  **read-only summary** of the day's recorded entries (`QuickTransactionSummary`).
  The agent cannot double-enter.
- A small `DayFiguresPanel` covers the day-level figures the ledger does not
  derive (commission, debts collected, other income, expenses) and writes
  them through the same audited writer.

**Financial correctness — verified in the browser and in the database:**

| Entry | Amount | Effect |
|---|---|---|
| Cash In | 250.00 | physical cash +250, E-cash unchanged |
| Cash Out | 80.00 | physical cash −80, E-cash unchanged |
| Airtime Sale | 20.00 | physical cash +20, E-cash −20 — **a transfer, not profit** |
| Commission | 45.00 | net accountability +45 |

The report's live panel showed *"Airtime Sale — Operational transfer only"* and
the final accountability difference was **GH₵0.00 BALANCED** with closing cash
45 = commission 45. **No double-counting**: the report derives totals from the
entries and never adds them again.

---

## 4. Two supported workflows

**Workflow A (record as customers arrive).** Agent taps Quick Transaction,
records entries, then opens the separate End-of-Day Report, which presents
those entries as supporting information and as the source of calculated totals.
The agent confirms actual closing physical cash and E-cash and submits.

**Workflow B (totals only).** The agent records nothing and enters the day's
totals through the existing end-of-day process. **Still fully supported** — the
entry form is only replaced by a read-only summary when the day actually has
recorded entries; a day with no entries keeps the original manual path.

The end-of-day report is **never** auto-submitted because a transaction was
recorded. Draft saving, submission and discrepancy explanations are unchanged.

---

## 5. Test account subscription restriction

### Cause

The account was a legitimate **administrator of a real business**, but that
business had **no paid package**. `enforcePaidOperations` gates on the
*tenant's* subscription, so every operational screen redirected to Billing &
Plan — including location creation. The account was never "a demo account" in
any recognisable sense; it was an owner of an unpaid workspace.

### Fix

A new `AccountEntitlement` table grants **one named account** a time-boxed,
audited exception to the package gate and the package limits.

| File | Change |
|---|---|
| `src/lib/billing/test-entitlements.ts` | **New.** Grant / revoke / lookup |
| `src/lib/billing/access.ts` | `account_exempt` access reason |
| `src/lib/pricing/limits.ts` | Limits skipped for a granted account |
| `src/lib/tenant.ts` | `enforcePaidOperations` takes the session user id |
| `scripts/account-entitlement.ts` | **New.** `diagnose` / `grant` / `list` / `revoke` |
| `prisma/migrations/20270201_account_test_entitlement/` | **New.** Additive table only |

**Security properties, all enforced server-side:**

- Resolution is by **verified session `userId` + `tenantId`**. Nothing a
  browser sends — email, header, form field — can select the exception. This
  is covered by a test that posts the owner's email, a tenant code and a flag
  and confirms the exception is **not** granted.
- Grants are **admin-only, time-boxed** (1–365 days, max enforced) and
  **self-expiring**.
- No subscription, payment or invoice record is created, changed, or marked as
  paid. **No tenant-wide exemption.**
- Other accounts in the same tenant remain on ordinary package rules.
- Every grant and revoke writes an **audit log** entry recording the reason
  and the authorising operator.
- The grant is idempotent — a repeated operator command returns the existing
  grant rather than stacking a second one.

**Verified:** before the fix the account was redirected to Billing & Plan;
after a 30-day grant it can create a location, while a separate unpaid
account remains correctly blocked.

---

## 6. Files and database changes

**52 files changed, 3,786 insertions, 99 deletions.**

**New (11 source/test + migration + script):**
`src/lib/location-code.ts` · `src/components/LocationCode.tsx` ·
`src/lib/actions/quick-transaction.actions.ts` ·
`src/components/momo/QuickTransactionPanel.tsx` ·
`src/components/momo/QuickTransactionSummary.tsx` ·
`src/components/momo/DayFiguresPanel.tsx` ·
`src/lib/billing/test-entitlements.ts` ·
`scripts/account-entitlement.ts` ·
`prisma/migrations/20270201_account_test_entitlement/migration.sql` ·
`tests/location-code.test.ts` · `tests/location-code-actions.test.ts` ·
`tests/quick-transaction.test.ts` · `tests/test-account-entitlement.test.ts`

**Modified:** `prisma/schema.prisma` · `prisma/schema-pg.prisma` ·
`src/lib/actions/location.actions.ts` · `src/lib/validations.ts` ·
`src/lib/tenant.ts` · `src/lib/billing/access.ts` · `src/lib/pricing/limits.ts` ·
`src/lib/admin-nav.tsx` · `src/app/globals.css` ·
`src/app/admin/(workspace)/locations/page.tsx` ·
`src/app/admin/(workspace)/locations/[id]/page.tsx` ·
`src/app/admin/(workspace)/ledger/page.tsx` ·
`src/app/worker/(workspace)/dashboard/WorkerDashboardClient.tsx` ·
`src/app/worker/daily/[id]/page.tsx`

**Database change — additive only.** One new table `AccountEntitlement` with
three indexes and two cascading foreign keys. **No existing column, row,
subscription or financial value is touched.** Rollback is a single
`DROP TABLE "AccountEntitlement";`. Both `schema.prisma` (SQLite) and
`schema-pg.prisma` (Postgres) were updated.

**Also renamed:** admin nav "Transaction Ledger" → "Quick Transactions";
admin ledger page heading and copy; "Ledger" removed from the agent-facing
interface. Internal DB names and API terminology were **not** renamed.

---

## 7. Tests run and actual results

**Full suite: 200 test files, 2,311 tests — all passing** (499 s).

New coverage — **46 new tests, all passing**:

| File | Tests | Covers |
|---|---|---|
| `tests/location-code.test.ts` | 7 | Format, excluded characters, uniqueness, collision retry |
| `tests/location-code-actions.test.ts` | 10 | Auto-generation, ignored posted code, immutability, tenant isolation, existing codes preserved |
| `tests/quick-transaction.test.ts` | 15 | All three types, validation, tenant/location scoping, financial effects, no double-counting |
| `tests/test-account-entitlement.test.ts` | 14 | Redirect before fix, grant works, ordinary account stays blocked, **browser-spoofing rejected**, limits still enforced |

`npx tsc --noEmit` → **clean**. `npx next build` → **succeeded**.

**Browser QA (real Chromium, real login, real data):** 25 screenshots in
`docs/qa/quick-transaction/`. Verified at desktop 1440 px, tablet 834 px,
mobile 390 px and 360 px.

| Check | Result |
|---|---|
| Cash In / Cash Out / Airtime Sale recorded | ✅ 4 entries + 1 commission in DB |
| Duplicate submission rejected | ✅ exactly one GH₵35.00 row |
| Generated code format `LOC-XXXXXX` | ✅ `LOC-GQ2E5M` |
| Existing code preserved | ✅ `ACC-QA` unchanged |
| Code read-only on edit | ✅ 0 editable code inputs |
| Copy button works | ✅ |
| Mobile layout, no overflow | ✅ 390 px and 360 px |
| Report shows read-only summary, no entry form | ✅ 0 "Save Cash In" buttons |
| Report submits and balances | ✅ GH₵0.00 BALANCED, submitted |
| Quick Transaction blocked after submission | ✅ button disabled, notice shown |
| Audit log written | ✅ `location.created`, `momo.transaction_recorded` ×5, `daily_account.submitted` |

---

## 8. Security and tenant isolation

- **Tenant isolation:** every query scoped by the server-resolved `tenantId`;
  cross-tenant account access returns failure (covered by test).
- **Location-level access:** a transaction binds to the agent's own
  `locationId`; another agent's location is not reachable.
- **Server-side validation:** amount, type, tenant, location, agent, business
  date and entitlement are all re-derived server-side. No client value is
  trusted.
- **Auth/session:** all new actions require a verified worker or admin
  session; unauthenticated access is rejected.
- **Audit logging:** location creation, transaction recording, day figures,
  entitlement grants and revocations are all audited.
- **Financial integrity:** customer principal is never counted as revenue or
  profit; airtime is a transfer; no double-counting; closing cash and E-cash
  remain separately entered and confirmed.
- **Duplicate protection:** idempotency keys plus a uniqueness constraint.
- **Business date:** Ghana business-date rules applied server-side.
- **Ordinary customers:** unaffected — only a deliberately granted account
  bypasses the package gate.

---

## 9. UI/UX defects found and corrected

| Defect | Fix |
|---|---|
| "use server" module exported non-function constants → runtime error | Constants made module-local, exported as types |
| Numeric spin arrows overlapped the amount value on mobile | `.amount-input` appearance suppression added |
| Panel header pushed the amount field below the fold on mobile | Description hidden when the panel is open on small screens |
| Day-figures `<select>` and amount had no accessible label association | `htmlFor` + stable `id`s added |
| "Ledger" jargon on agent-facing screens | Renamed to Quick Transaction |
| Amounts formatted inconsistently between panels | All switched to the shared `CediAmount` component |
| Report copy still said figures "come from the transaction ledger" | Reworded to plain English |
| End-of-Day card looked like the Quick Transaction card | "END OF DAY" eyebrow + emerald accent added |

---

## 10. Commit, branch and PR

- **Commit:** `e3bd957c040931a57822103544ddb47930a11e46`
- **Branch:** `feat/maacash-quick-transaction`
- **Base:** `origin/main` @ `d586a19` — exactly one commit ahead
- **Worktree:** `BloomCore-One-quicktx` (isolated, alongside the canonical repo)
- **Pull request:** **not created** — creating one pushes the branch to the
  remote, which requires explicit approval.

---

## 11. Awaiting approval

Nothing has been pushed, merged, deployed or migrated to production. The
following need your explicit go-ahead:

1. **Push** the branch and open a pull request.
2. **Migration** — additive `AccountEntitlement` table. Recommend staging
   first, then a production run during a quiet window.
3. **Grant the exception** to `amegayiesaviour@gmail.com`. This is a
   deliberate operator action, not a code change:
   ```bash
   npx tsx scripts/account-entitlement.ts diagnose --email=amegayiesaviour@gmail.com
   npx tsx scripts/account-entitlement.ts grant \
     --email=amegayiesaviour@gmail.com \
     --by=your.email@company.com \
     --days=30 \
     --reason="Owner acceptance testing of location creation"
   ```
   The grant expires automatically. Please confirm the intended duration and
   the authorising identity to record.
4. **Deploy** to any environment.

### Not done, and why

- **No PR was opened.** Opening one pushes to the remote.
- **No production migration was run.** Requires staging verification and
  database-isolation checks first.
- **No production credentials or databases were used.** All QA ran against a
  disposable local SQLite database seeded with synthetic data only
  (`QA-QUICKTX-01`, `qa.agent@quicktx.local`, etc.).
- **No other agent's worktrees, branches, databases or processes were touched.**
