# MaaCash — Global Subscription Enforcement Report

**Date:** 2026-11-28
**Branch:** `docs/maacash-privacy-and-madave-demo-account`
**Scope:** global, server-side subscription enforcement across every
business-owner surface; immediate billing redirects; payment verification;
expiry and pre-restriction reminders; the Madave demonstration exemption.

---

## 1. Summary of what changed

| Requirement | State | Where |
| --- | --- | --- |
| One server-side subscription decision for every business-owner surface | **Implemented** | `src/lib/billing/access.ts` |
| Gating happens before any paid page shell, skeleton or data is served | **Implemented** | `src/middleware.ts` + `src/app/api/auth/tab/assertion/route.ts` |
| Every tenant-admin server action refuses money operations without a package | **Implemented** | `src/lib/tenant.ts` + 9 action modules |
| Payment activation only on server-confirmed Paystack verification | **Verified (already correct)** | `src/lib/billing/paystack*.ts` |
| Expiry reminders and pre-restriction warnings, deduplicated | **Implemented** | `src/lib/billing/reminders.ts` + `src/instrumentation-node.ts` |
| Madave demonstration tenant permanently exempt | **Implemented** | `src/lib/billing/access.ts` |

## 2. The single decision point

`resolveSubscriptionAccess(tenantId)` is the *only* place a subscription
decision is made. It resolves the canonical tenant (never a browser-supplied
value), then classifies into exactly one reason:

`active`, `grace_period`, `pending_payment`, `expired`, `failed`, `cancelled`,
`refunded`, `past_due`, `suspended`, `none`, `demo_exempt`,
`tenant_unavailable`.

It returns `operable` (may money operations run?), `billingRequired`, a
headline and a plain-language detail. Login, the middleware assertion and every
server-action guard all consume the same function, so there is no second policy
to keep in sync and no surface that can drift.

Two behaviours are deliberate and were changed from the previous code:

- **A business that has never purchased is no longer operable.** It resolves
  `pending_payment` and is sent to Billing & Plan. Previously it fell through to
  a grandfathered "no subscription row → allow" path, which is the root cause of
  the reported gating holes.
- **A workspace that is not `ACTIVE`/`PENDING_PAYMENT` resolves
  `tenant_unavailable`** and is refused regardless of subscription state — an
  exemption must never double as a way to reopen a closed workspace.

## 3. Why the redirect is immediate

The gate runs in `middleware.ts`, before the route tree renders. The
subscription state reaches the middleware inside the existing tab assertion
(`x-bloomcore-tab-assertion`), which is minted server-side by
`POST /api/auth/tab/assertion`:

- The route calls `resolveSubscriptionAccess(payload.tenantId)` — database
  access, canonical tenant, never anything the browser sent.
- The resolved state is written into the assertion as the `sub` claim.
- An ordinary tenant's assertion lives 120 seconds (`TAB_ASSERTION_SECONDS`).
- **A blocked tenant's assertion lives 15 seconds**
  (`BLOCKED_ASSERTION_SECONDS`), so a confirmed payment takes effect on the
  next navigation instead of being trapped behind a stale claim.

Consequence: a paid page can no longer begin rendering and then redirect. The
redirect is decided before the page exists, so there is no window in which
protected markup, skeletons or data appear.

Exempt from the gate, by design, so recovery stays possible:
`/admin/billing`, `/admin/first-login`, `/admin/recovery`,
`/select-workspace`, `/worker/first-login`, `/collector/first-login`, plus
sign-in and the unauthorized notice.

The gate never terminates a session and never reports a subscription state as
an authentication failure. Administrators are sent to
`/admin/billing?payment=required&state=<reason>`; workers and collectors to
`/unauthorized?reason=payment_required&state=<reason>`.

## 4. Server-action enforcement (defence in depth)

The middleware is a navigation gate, not an authorization boundary — a direct
`POST` to a server action never passes through it. Every tenant-admin action
therefore enforces the same rule itself:

- `requireTenantAdminWithSubscription()` in `src/lib/tenant.ts` =
  `requireTenantAdmin()` **plus** `enforcePaidOperations(tenantId)`.
- Switched to it: `association-governance.actions.ts`, `association.actions.ts`,
  `messaging-settings.actions.ts`, `momo-offline-draft.actions.ts`,
  `notification.actions.ts`, `sponsorship.actions.ts`, `tenant-policy.actions.ts`,
  `training.actions.ts`.
- `evidence-provenance.actions.ts` calls `enforcePaidOperations(ctx.tenantId)`
  directly (its own context shape).
- `requireTenantAdminMomo()` already enforced it and is unchanged.

So both the navigation path and the direct-call path reach the same
classifier, and neither can be bypassed by calling the action directly.

## 5. Payment verification

Activation remains gated on a **server-confirmed** Paystack verification — the
charge reference is verified against the Paystack API and the verified amount
and currency are compared before any subscription row is activated. Webhook
delivery is signature-checked and idempotent, and an unverified delivery is
rejected with 401. The `demo_exempt` path deliberately does **not** touch this
code: it grants no payment, creates no row, and cannot be used to fabricate a
settlement. This was verified, not rebuilt — see
`MAACASH_SUBSCRIPTION_GATING_DIAGNOSTIC.md` Issue C.

## 6. Reminders and pre-restriction warnings

`src/lib/billing/reminders.ts` provides `runSubscriptionReminderSweep(now)`:

- **Expiry reminders** at a configurable schedule,
  `MAACASH_SUBSCRIPTION_REMINDER_DAYS` (default `7,3,1,0` days before
  `periodEnd`).
- **Pre-restriction warnings** `MAACASH_SUBSCRIPTION_PRELOCK_REMINDER_DAYS`
  (default `3`) before the grace period ends, so the owner is warned before
  money operations stop.
- **Durable dedupe**: each reminder carries
  `billing:<kind>:<subscriptionId>:<periodEnd>` as a unique `dedupeKey` on
  `TenantNotification`. A second sweep for the same period is a no-op, so a
  restart or a duplicate timer cannot notify twice. The in-app notification is
  the guaranteed record; email is attempted only for a genuinely new dispatch.
- **Single-runner safety**: the sweep takes
  `SystemJobLease(REMINDER_LEASE_KEY = "subscription_reminder_sweep")` for five
  minutes, so multiple app instances do not all send the same reminder.
- **Scheduling**: `src/instrumentation-node.ts` runs the sweep on start-up and
  then on an interval (default 10 minutes,
  `MAACASH_SUBSCRIPTION_REMINDER_INTERVAL_MS`), disabled with
  `MAACASH_SUBSCRIPTION_REMINDER_SCHEDULER=disabled`.

## 7. The Madave demonstration exemption

Madave is exempt through the classifier itself — not through a second gate, a
client flag or a database edit:

- Matched on the **canonical tenant code** against
  `MAACASH_DEMO_TENANT_CODES` (comma-separated). Read on every call, so a
  configuration change takes effect without a restart.
- A tenant cannot join the allowlist by renaming itself: the match is on the
  immutable code assigned at provisioning and resolved server-side from the
  authenticated session.
- Resolves `demo_exempt` (operable, no billing action). The reason differs from
  `active`, so reporting and the Billing & Plan page can identify the
  arrangement; the billing page renders an explicit "Owner-designated
  demonstration workspace" notice.
- Grants **only** subscription-gate passage. Authentication, MFA, roles,
  branch isolation, tenant isolation, financial controls and session security
  are untouched — proven by `tests/madave-demo-exemption.test.ts`.

Full detail: `MAACASH_MADAVE_DEMO_ACCOUNT_REPORT.md`.

## 8. Test evidence

| Suite | Covers | Result |
| --- | --- | --- |
| `tests/madave-demo-exemption.test.ts` | Exemption, non-fabrication, renaming, empty allowlist, isolation, role denial, closed workspace | 12 passing |
| `tests/dashboard-access-states.test.ts` | Every blocked state redirects; never-purchased business goes to Billing | passing |
| `tests/subscription-gate-middleware.test.ts` | Gate ordering, every blocked reason, worker notice vs admin billing, recovery routes stay open, legacy assertions, blocked TTL | 11 passing |
| `tests/subscription-reminders.test.ts` | Due-day schedule, severity, silence off-schedule, durable dedupe, renewal re-schedule, pre-restriction warning, non-operating states, no-period skip, admin email, email-unconfigured fallback, concurrent-lease exclusion | 12 passing |
| Full unit suite | Whole repository | see §9 |

## 9. Release gate

The individual gates were run directly:

| Gate | Command | Result (2026-11-28) |
| --- | --- | --- |
| TypeScript | `npm run typecheck` | passed |
| Unit and integration (SQLite) | `npm test` | 187 files, 2,148 tests passed |
| PostgreSQL | `npm run test:pg` | 15 files, 61 tests passed (disposable PostgreSQL 16.15, loopback, database `maacash_test_gate`) |
| Lint | `npm run lint` | 0 errors, 217 pre-existing warnings |
| Production build | `npm run build` | passed (Next.js 16.4.6, 24 static pages generated) |
| End-to-end (mobile Chromium, as CI runs it) | `npm run test:e2e -- --project=mobile-chromium` | 21 tests passed (3.4 min) |

The first PostgreSQL run failed 12 tests in four files because those fixtures created a tenant without a package, which the new global policy correctly blocks. Each fixture now seeds a confirmed package (the same shape the SQLite fixtures use); the rerun passed 61/61. No gate was weakened, no timeout raised and no assertion relaxed.

## 10. Operational follow-up

- Set `MAACASH_DEMO_TENANT_CODES` in the Render environment to Madave's
  canonical tenant code (recorded in the owner's deployment notes, not in this
  repository). Until it is set, no tenant is exempt — the safe default.
- Set `PLATFORM_PAYMENT_NOTIFICATION_EMAIL` so platform payment notices have a
  recipient.
- Reminder scheduling is on by default; set
  `MAACASH_SUBSCRIPTION_REMINDER_SCHEDULER=disabled` only if an external
  scheduler is used instead.
- **Reminder timing on the free plan.** The sweep is in-process, and the free
  Render plan sleeps an idle service, so a reminder may fire on the next wake
  rather than at the exact configured moment. The lease plus the per-period
  dedupe key prevent double sends. For exact timing, trigger the sweep from an
  external scheduler, following the existing risk-retention cron pattern.

## 11. Deployment status

**Not deployed.** No Render CLI, Render API key or production database access
was available, and no production environment variable was changed. The code and
tests are on branch `docs/maacash-privacy-and-madave-demo-account`. Until
`MAACASH_DEMO_TENANT_CODES` is set, **no tenant is exempt** — including
Madave.
