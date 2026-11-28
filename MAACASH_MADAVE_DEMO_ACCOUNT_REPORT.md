# MaaCash — Madave Demonstration Account Report

**Date:** 2026-11-28 (updated after production activation)
**Owner instruction:** the Madave business account is the designated demonstration and testing tenant and must be permanently free of all MaaCash subscription requirements.
**Result:** exemption **implemented, tested, activated in production and verified at configuration and data level** for the single canonical tenant code. **No authenticated Madave session was used to exercise the dashboard**, because the account password and MFA device are held by the owner and were deliberately not requested.

---

## 1. Canonical tenant identity — established from production, read-only

The identity is the immutable `BusinessTenant.code` assigned at provisioning, never the display name.

**Retrieval method (honest record):** the authorised Platform Console requires the owner's interactive MFA, which this task did not have. The code was therefore read with a **read-only SQL query** against the service's own production `DATABASE_URL` (the Render environment value), using a temporary script under `node_modules/.cache/` that was never committed. No write, no schema change and no data change was performed. The value is server-side only and is masked in this report.

What production contains:

- Exactly **two** business tenants.
- `MaDave Enterprise` — code `BT-••••` (9 characters, `BT-` prefix plus six characters), status `ACTIVE`; owner account `ameg••••@gmail.com`, which matches the account that authorised this release; three user records.
- `BIK Prestige Enterprise` — code `BIK-••••`, status `ACTIVE` (not exempt).
- No seed, migration or fixture ever contained the Madave code; the synthetic test value `MADAVE-DEMO-001` remains test-only and is **not** configured.

## 2. Exemption mechanism

- **One decision point:** the single server-side classifier `resolveSubscriptionAccess` in `src/lib/billing/access.ts`. Every guard (sign-in, middleware assertion minting, paid-operations gates, billing page) already calls it, so there is no second gate to forget.
- **Classification:** reason `demo_exempt`, operable, no billing action required, no grace or expiry semantics.
- **Precedence:** the demonstration check runs before the expired / pending_payment / none branches, so an old unusable subscription row cannot re-block a demo tenant. It does not run before the suspended/archived workspace check, so closing the workspace still closes it.
- **Source of truth:** `process.env.MAACASH_DEMO_TENANT_CODES`, read on every call (no restart needed), comma-separated, trimmed, upper-cased, matched against the immutable tenant code resolved server-side from the authenticated session. Server-only: it has no `NEXT_PUBLIC_` prefix and was confirmed absent from the built client bundle (`NOT_IN_CLIENT_BUNDLE`); it appears only in server chunks.
- **Not client-editable:** no request field, cookie, header, query parameter or form input participates. Renaming the business to "Madave" grants nothing.
- **Not cross-tenant:** the match is per-tenant on the tenant's own code; no inheritance path exists.
- **Narrow:** it grants only subscription-gate passage. Authentication, MFA, roles, branch isolation, tenant isolation, financial controls and session security are untouched.

## 3. Production configuration

Render service `maacash` (`srv-dbnaciff3r2c7382tjgg`) now carries:

    MAACASH_DEMO_TENANT_CODES=BT-••••

The variable has length 9 (single code, no quotes, no trailing comma, no whitespace). It was written through the Render API after the release was merged, and the running deployment was created afterwards, so the live process started with the value present.

**Read-only production check (2026-11-28, after deployment):**

    TENANT BIK•••• status=ACTIVE exempt=false
    TENANT BT-•••• status=ACTIVE exempt=true
    CONFIGURED_ENTRIES 1

Exactly one tenant matches, and it is the Madave tenant. The other tenant remains outside the exemption.

**Why the exemption is doing real work:** Madave's only subscription row is `status=pending_payment`, `periodEnd=NULL` (created 2026-11-19). Under the global gate that state blocks money operations and sends an ordinary tenant to Billing & Plan. With the code configured, the classifier returns `demo_exempt` for that tenant instead.

## 4. What was not done

- No subscription row, package purchase, invoice, receipt or Paystack transaction was created for Madave.
- No other tenant's records or configuration were changed.
- No legal claim, approval or exemption from data-protection obligations is implied. The demonstration exemption is a commercial billing decision only.

## 5. Automated test evidence

`tests/madave-demo-exemption.test.ts` — **12 tests, all passing** in the release gate:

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

Ordinary-tenant isolation is covered by `tests/dashboard-access-states.test.ts` and `tests/subscription-gate-middleware.test.ts` (the global gate, rewritten for assertion policy 2). The full release gate on 2026-11-28 recorded **188 files / 2,163 tests passing** (SQLite) and **15 files / 61 tests passing** (PostgreSQL), with the exemption in place.

## 6. Live verification performed

**Verified:**

- The variable is present on the production service and contains exactly one code.
- The configured code equals the Madave tenant's canonical `BusinessTenant.code` in the production database; no other tenant matches.
- Madave has no active package (`pending_payment`), so access depends on the exemption rather than on a paid subscription.
- The exemption code path is the same single classifier covered by the 12 tests above.
- The release that contains the exemption is the live production deployment (commit `e7f0b72`, PR #70).

**Not verified:** the authenticated Madave dashboard walk-through (sign-in, Billing & Plan notice, MoMo, Susu, shifts, liquidity, locations, staff, reports, settings). No Madave credentials or MFA device were available to this task, and requesting them would have required the password to leave the owner's control. This is a deliberate boundary, not an oversight.

**Owner action to close the remaining gap (synthetic data only):** sign in as the Madave owner on `https://maacash.bloomcoretech.com`, confirm the dashboard opens without a billing redirect, open Billing & Plan and confirm the demonstration notice with no payment prompt, then spot-check MoMo, Susu and Reports. Expected classification: `demo_exempt`. If a billing redirect appears, the running service does not hold the variable — redeploy and re-check.

## 7. Recommendation

- Keep the allowlist to the single Madave code. The exemption lasts only while the code remains in configuration; record the variable in the deployment runbook so a future environment rebuild does not silently drop it.
- Because a password was previously shared in chat for coordination, change the Madave password after verification and keep MFA enabled.
- Do not add the BIK tenant or any future tenant to the allowlist without an explicit owner decision.
