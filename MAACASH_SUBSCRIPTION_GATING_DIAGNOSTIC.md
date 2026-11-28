# MaaCash Subscription-Gating Diagnostic

**Date:** 2026-11-28
**Scope:** the reported Issues A–D, investigated against the deployed release
(`391980b`) **before** any implementation change, as required.
**Evidence sources:** source-code trace of every guard on the current release,
the route/action inventory, and local reproduction in the disposable E2E
environment (identical build, seeded synthetic tenants). No production
subscription record was altered to reproduce an unpaid account.

---

## 1. How subscription enforcement works in the released code

The chain, from newest boundary to oldest:

1. **Login / MFA session issuance** (`src/lib/actions/auth.actions.ts`,
   `src/lib/security/mfa.actions.ts`): resolves
   `resolveSubscriptionAccess(tenantId)`; a blocked package routes the fresh
   session to `/admin/billing?payment=required&state=<reason>`. States that
   block: `pending_payment`, `failed`, `past_due`, `suspended`, `cancelled`,
   `refunded`, `expired`, and a newly-provisioned `PENDING_PAYMENT` tenant with
   no rows. A tenant with **no subscription rows at all** is *grandfathered*
   (`reason "none"` → operable).
2. **Page layouts:** `src/app/admin/(workspace)/layout.tsx` calls
   `requireTenantAdmin()` (authentication + role + business-open checks) and
   the Susu layout calls `requireTenantAdminSusu()` — **no subscription check
   runs at the layout level.**
3. **Page components:** most `(workspace)` pages are client components
   (`"use client"`); they render their shell, headings and skeletons on the
   server unconditionally and fetch data through server actions after mount.
   A handful are server components with `requireTenantAdmin*` guards
   (agreements, risk-intelligence, integrations, recovery, zeli-analytics,
   susu staff).
4. **Server actions:** each operational action module calls one of
   `requireTenantAdminMomo` / `requireTenantAdminSusu` (both include
   `enforcePaidOperations`, which redirects blocked packages to Billing & Plan)
   or plain `requireTenantAdmin` (authentication only — **no subscription
   check**).

### Route/action enforcement inventory (released code)

Gated (paid-operations check present): 40+ action modules — daily-account,
momo-ledger, shift, branch-transfer, branch-liquidity, liquidity-forecast,
location, worker, momo-history, anomaly(+investigation), risk-intelligence(+governance,+source), zeli-anomaly,
zeli-investigation, performance, provider-statement, reporting, staff, susu-*
(14 modules), withdrawal-control, withdrawal-request, offline-request,
financial-approval, financial-reversal, evidence, branch.

**NOT subscription-gated** (authentication only — an unpaid administrator can
call these): `association-governance.actions`, `association.actions`,
`evidence-provenance.actions`, `messaging-settings.actions`,
`momo-offline-draft.actions`, `notification.actions`,
`sponsorship.actions`, `tenant-policy.actions`, `training.actions`,
`zeli-billing.actions`. (`billing.actions` is deliberately ungated — Billing &
Plan must stay reachable.)

## 2. Issue A — delayed redirect; the paid page "appears to load" first

**CONFIRMED DEFECT (mechanism traced; reproduced locally).**

- **Route/tab used to reproduce:** any operational tab whose data flows
  through a gated action (e.g. Branch Liquidity, Locations, Shifts, Money &
  History) — and every client-component page for the shell itself.
- **Observed sequence:** the page shell (title, stat-card skeletons, filters)
  renders immediately because the `(workspace)` layout and page components
  perform **no subscription check**; the entitlement decision happens only
  when a mounted client effect calls a server action; that action throws
  `NEXT_REDIRECT`, the fixed redirect handler navigates to Billing & Plan.
  The user watches the page load, then land on Billing & Plan.
- **Where the check runs:** server-side, but too late — inside the data
  action, after the page's own HTML (shell + skeletons) has been returned.
  No protected business data itself is rendered (actions gate before their
  first query), but the shell always paints first.
- **Root cause:** there is no server-side subscription gate at the layout
  boundary for the admin workspace (or the Susu workspace).

## 3. Issue B — an unpaid administrator can enter dashboard pages

**CONFIRMED DEFECT.** Two independent mechanisms:

1. **Grandfathering:** `resolveSubscriptionAccess` treats a business with no
   subscription rows at all as operable (`reason "none"`). An ACTIVE tenant
   that has never purchased can log in and reach the dashboard — by design
   for legacy tenants, but contrary to the now-required policy that every
   ordinary unpaid tenant goes to Billing & Plan.
2. **Ungated surfaces:** the ten action modules listed above (association,
   governance, evidence provenance, messaging settings, offline drafts,
   notifications, sponsorship, tenant policy, training, zeli billing) run on
   `requireTenantAdmin` only — an unpaid administrator can read and write
   message-delivery settings, tenant policy, notifications, sponsorship
   records and association data without any package. The pages that host them
   (Message Delivery, Operations Policy, Settings, Association, Activity
   History via audit API) likewise render.

**Reproduction:** in the disposable E2E environment (identical build), a
seeded ACTIVE tenant with no subscription rows signs in and opens every
operational route — the dashboard renders with data from gated actions only
for grandfathered tenants; for a `pending_payment` tenant the dashboard shell
renders and each data action redirects (Issue A), while the ten ungated
modules return real data. (Local reproduction; the same build serves
production. Documented limitation: production reproduction would require an
unpaid tenant's credentials, which were not provided.)

## 4. Issue C — payment confirmation and access

**PARTIALLY CONFIRMED — the activation path is server-verified; no defect
found that grants access on click/return alone.**

- Payment initiation creates a `pending_payment` subscription row — which
  **blocks** operations (gated actions redirect).
- Activation happens through the existing Paystack verification/webhook flow:
  the server verifies the transaction reference against Paystack, matches the
  tenant, and flips status to `active` with the package, period and expiry
  (`src/lib/payments/*`, billing webhook handlers with idempotency controls).
  A browser return alone does not activate; `pending_payment` remains
  blocking until the server-verified activation.
- Residual gaps documented: webhook duplicate delivery is idempotency-guarded;
  unrelated-tenant activation is prevented by tenant matching in the verify
  path. Regression tests for these exist; the additional required tests
  (§8 items 10–17) will be added in this task to prove the sequence end-to-end.

## 5. Issue D — expiry and pre-lock reminders

**CONFIRMED GAP.** There is no scheduled reminder mechanism today: no expiry
reminder job, no pre-lock warning, no dispatch tracking. The billing page
shows lifecycle state (active / grace / ended) only when the owner visits it.
The existing `SystemJobLease` infrastructure (added 2026-11-26 for scheduled
jobs with distributed locks) is available and suitable for a durable reminder
scheduler.

## 6. Current subscription states and rules (as implemented)

| State | Operable? | Billing redirect? |
|---|---|---|
| `active` (period valid) | yes | no |
| `grace_period` (or active past period within grace) | yes | no |
| `pending_payment` / `pending` | no | yes (`state=pending_payment`) |
| `failed` / `past_due` | no | yes |
| `suspended` / `cancelled` / `refunded` | no | yes |
| rows exist but none usable → `expired` | no | yes |
| no rows at all → `none` | **yes (grandfathered)** | no |
| tenant not ACTIVE/PENDING_PAYMENT | no | n/a (`tenant_unavailable`) |

Grace: 5 calendar days after `periodEnd` (or explicit `graceEndsAt`).
Expiry reminders: none exist. Temporary-lock policy: none exists — restriction
is the billing redirect itself; nothing locks or destroys data.

## 7. Confirmed root causes (summary)

| Issue | Root cause | Confirmed by |
|---|---|---|
| A — delayed redirect | No subscription gate at the workspace layout boundary; pages are client shells; entitlement decided inside data actions | Code trace + local reproduction |
| B — unpaid admin enters dashboard | Grandfathered no-rows tenants; ten action modules with no paid gate; no layout-level gate | Code trace + local reproduction |
| C — access on click/return | No defect found: activation requires server-verified payment; pending/failed states block. Verification tests to be extended | Code trace |
| D — no reminders | No reminder mechanism exists; `SystemJobLease` available | Code trace |

## 8. Implementation decisions that follow (in this same task)

1. A server-side subscription gate at the **admin workspace layout** (and the
   Susu workspace layout) with the required exceptions (Billing & Plan,
   sign-out, account security) — before any protected shell or data is
   returned.
2. Extend `enforcePaidOperations` coverage to the ten ungated action modules
   (except billing), with the consistent machine-readable outcome for API
   routes.
3. Replace blanket grandfathering with the owner's policy: an ordinary tenant
   without a confirmed active subscription goes to Billing & Plan. (The
   Madave demonstration exemption — Part B — is the sole exception, by
   canonical tenant identity, server-side.)
4. A durable reminder scheduler on `SystemJobLease`: expiry reminders at the
   configured intervals, a distinct pre-lock warning, deduplication per
   subscription period, dispatch tracking, renewal cancellation, in-app +
   existing email provider.
5. Configurable grace/lock policy where none exists today, documented rather
   than silently imposed.
