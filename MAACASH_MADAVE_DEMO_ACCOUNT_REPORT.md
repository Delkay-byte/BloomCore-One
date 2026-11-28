# MaaCash — Madave Demonstration Account Report

**Date:** 2026-11-28
**Owner instruction:** the Madave business account is the designated demonstration and testing tenant and must be permanently free of all MaaCash subscription requirements.
**Result:** exemption **implemented and tested**; **not active in production** — the canonical tenant code is not known and is not configured. **Not deployed.**

---

## 1. Canonical tenant identity — not identified with certainty

The instruction requires a stable identifier, never a display name. What the repository contains:

- docs/maacash-android-acceptance-checklist.md names the business "MaDave Enterprise (test)" and gives a test login, but **no tenant code**.
- No seed, migration, fixture or documentation records a Madave tenant code.
- The tests use the synthetic code MADAVE-DEMO-001, which is **not** a production value and must not be configured.

Because the canonical code could not be established from the repository and no authenticated Madave session was available, the identity is **ambiguous**. Per instruction the work stopped short of guessing: the mechanism is configuration-driven, and the owner must supply the code.

**What the owner must do:** sign in as the Madave administrator, read the tenant's canonical code (the immutable code assigned at provisioning — not the display name), and set it in the deployment configuration:

    MAACASH_DEMO_TENANT_CODES=<madave-canonical-code>

Until that variable is set, the exemption matches nobody and Madave is treated as an ordinary unpaid business. This is deliberate: an empty or unset allowlist must never exempt anyone.

## 2. Exemption mechanism

- **One decision point:** the single server-side classifier resolveSubscriptionAccess in src/lib/billing/access.ts. Every guard (sign-in, middleware assertion minting, paid-operations gates, billing page) already calls it, so there is no second gate to forget.
- **Classification:** reason demo_exempt, operable, no billing action required, no grace or expiry semantics.
- **Precedence:** the demonstration check runs before the expired / pending_payment / none branches, so an old unusable subscription row cannot re-block a demo tenant. It does not run before the suspended/archived workspace check, so closing the workspace still closes it.
- **Source of truth:** process.env.MAACASH_DEMO_TENANT_CODES, read on every call (no restart needed), comma-separated, trimmed, upper-cased, matched against the immutable tenant code resolved server-side from the authenticated session.
- **Not client-editable:** no request field, cookie, header, query parameter or form input participates. Renaming the business to "Madave" grants nothing.
- **Not cross-tenant:** the match is per-tenant on the tenant's own code; no inheritance path exists.
- **Narrow:** it grants only subscription-gate passage. Authentication, MFA, roles, branch isolation, tenant isolation, financial controls and session security are untouched.

## 3. What was not done

- No subscription row, package purchase, invoice, receipt or Paystack transaction was created for Madave.
- No other tenant's subscription records were changed.
- No production configuration was changed (no Render access).
- No claim is made that Madave currently has the exemption in production.

## 4. Revenue-reporting distinction

Because the classifier's reason is demo_exempt rather than active, reporting can separate the account without inventing revenue. The billing page renders an explicit owner-designated demonstration notice, and expiry reminders skip the tenant (its state is never pending, expired or past due). No invoice or receipt is generated for it.

## 5. Automated test evidence

tests/madave-demo-exemption.test.ts — **12 tests, all passing** in the focused run of 2026-11-28:

1. The configured canonical code receives the permanent exemption.
2. No payment or package row is fabricated.
3. The exemption survives logout and login (classification is session-independent).
4. Case-insensitive canonical-code match.
5. Another tenant does not inherit it.
6. Renaming to "Madave" without the canonical code gains nothing.
7. An empty allowlist exempts nobody.
8. The exemption overrides an expired or unusable package row.
9. A suspended or archived demo workspace stays closed.
10. Role denial still stands for the demo tenant (a worker session on the admin surface is refused even with the exemption).
11. The paid-operations guard opens for the demo tenant.
12. Precedence: the demo reason wins over a stale expired row.

Ordinary-tenant isolation is covered by tests/dashboard-access-states.test.ts (12 tests, every blocked state redirects) and tests/subscription-gate-middleware.test.ts (11 tests, the global gate). The full suite (187 files, 2,148 tests) and the PostgreSQL suite (15 files, 61 tests) pass with the exemption in place.

## 6. Live verification — not performed

**Status: NOT COMPLETED — BLOCKED.** There was no Render CLI, no Render API key and no production database access, so the exemption could not be deployed or activated, and no authenticated Madave session was available for dashboard testing with synthetic data. Nothing in this report should be read as live-verified.

After the owner sets the code and the change is deployed through the protected process, verification should cover: business-owner sign-in, dashboard landing, Billing & Plan (with the demonstration notice and no payment prompt), MoMo pages, Susu pages, shift management, liquidity, locations, staff and access, reports, integrations, settings, operational guide and support — each must open without a billing redirect, using synthetic data only.

## 7. Recommendation

- Set the canonical code in the deployment environment, then verify the routes above.
- Because a password was previously shared in chat for coordination, change the Madave password after verification and keep MFA enabled.
- Keep the allowlist to the single Madave code. The exemption is permanent only for as long as the code remains in configuration; add a note to the deployment runbook so a future environment rebuild does not silently drop it.
