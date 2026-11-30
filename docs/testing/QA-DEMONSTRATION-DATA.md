# QA / demonstration business — data specification

Status: **generator committed and tested.** `scripts/demo/generate-qa-data.ts`
creates one obviously-synthetic business for demonstrations and operator
training. It is dry-run by default, refuses production and hosted databases,
and is covered by `tests/qa-demo-data.test.ts`.

## 1. Purpose

A single, obviously-synthetic business that lets an owner, an auditor or a
prospective customer see the controls working on realistic volumes — without
touching a real customer, a real cedi or the real Madave account.

## 2. Safety rules (non-negotiable)

1. **Synthetic only.** No real names, phone numbers, Ghana Card numbers or
   account numbers. Every customer name is drawn from a fixed synthetic list;
   every phone number uses the reserved `000` block; staff emails end
   `@demo.invalid`.
2. **A separate tenant.** Code `QA-DEMO`, id `qa-demo-tenant`, name
   `MaaCash Demonstration Co. (synthetic)`. It never shares a tenant with a
   paying customer, and it is granted the *internal demonstration* subscription
   exemption rather than a paid subscription.
3. **Never production.** The generator refuses to run unless
   `QA_DEMO_CONFIRM=CREATE_SYNTHETIC_DEMO_TENANT`, refuses `NODE_ENV=production`,
   refuses known hosted provider hosts, and accepts only SQLite or a loopback
   PostgreSQL host. These are environment checks; tenant identity is checked
   separately (rule 5).
4. **Credentials are never printed, logged or committed.** Staff accounts are
   created with a random, unreported hash and `forcePasswordReset = true`. An
   owner may supply `QA_DEMO_ADMIN_PASSWORD_HASH` (a bcrypt hash, not a
   password) to make the demo accounts usable; the generator never reads or
   echoes a plaintext password.
5. **Reset is one command and tenant-scoped.** After connecting, the generator
   re-checks the tenant identity: an existing `QA-DEMO` row must carry the
   expected name or the run aborts. Reset deletes only rows whose tenant is
   `qa-demo-tenant` (plus early-build rows identified by the deterministic id
   prefix), never a wildcard.
6. **Idempotent.** A second apply with the tenant present reads the existing
   counts and reports `created: false`; it does not duplicate rows. Use
   `--reset --apply` to rebuild from the fixed seed.

## 3. Dataset (standard profile)

| Dimension | Volume | Shape |
| --- | --- | --- |
| Branches | 5 | Accra Central, Kumasi Adum, Takoradi Market, Tamale Lamashegu, Cape Coast Kotokuraba |
| Staff | 2 administrators, 3 supervisors, 5 collectors | The second administrator makes the maker-checker walkthrough real; the sole-administrator exception is exercised by removing them in a copy, not by shipping a tenant that cannot dual-control |
| Customers | 100 | 100 synthetic names, one Susu account and one active cycle each |
| Contributions | 520 net (+ reversals) | Spread across a 31-day cycle, collector and office channels, every 25th reversed with a reason |
| Withdrawals | 60 | Commission taken on first withdrawal; 55 completed, 3 pending, 2 rejected |
| Remittances | 20 | 15 clean, 5 with a declared/expected variance |
| Daily accounts | 60 | 5 branches × 12 days; 12 carry a revision and a correction reason. A *pending* correction is produced live in the walkthrough because it is an approval in flight, not a historical row |
| Disputes | 10 | 4 open, 2 under review, 2 upheld, 2 declined |
| Discrepancies | 15 | 9 resolved, 6 open, spread over the remittances with a variance |
| Financial approvals | 6 | 3 pending, 1 consumed, 1 rejected, 1 expired |
| Audit rows | 900+ | One per money movement, plus security events |

Money is integer cedis in the schema's `Decimal` columns, derived from the
rows rather than hand-written, so the demo ledger balances by construction.

The data is generated from a fixed seed (`20261129`), so every run produces the
same figures. A reviewer can therefore say "the Kumasi branch should show
GH₵X collected" and be right every time.

A **small** profile (12 customers, 60 contributions, 12 withdrawals, 12 daily
accounts, 4 remittances, 3 discrepancies, 3 disputes) exists for quick
walkthroughs and demos on a laptop. The standard profile is the acceptance
contract: at least 500 net contributions, 10 disputes and 15 discrepancies.

## 4. How to run

```powershell
# Dry run against the configured database: prints the planned volumes only.
npm run demo:qa

# Create, then verify the row counts and derived totals.
npm run demo:qa:apply

# Rebuild from the fixed seed (same tenant only).
npm run demo:qa:reset

# Small profile.
npx tsx scripts/demo/generate-qa-data.ts --apply --profile=small
```

The summary names the seed batch (`QA-DEMO:<profile>:qa-demo-tenant`) and the
counts, totals and tenant id. The same summary is asserted by
`tests/qa-demo-data.test.ts` on a disposable SQLite database.

The generator is a repository script, not an application route: it cannot be
triggered by an HTTP request and it carries no default credentials.

## 5. Three-level evidence matrix

Every claim about the platform is evidenced at the level where it can actually
be observed. A screenshot is not engineering evidence, and a unit test is not
business evidence.

| Level | Question it answers | Evidence | Where it lives |
| --- | --- | --- | --- |
| **Engineering** | Does the control behave correctly under adversarial conditions? | Unit, PostgreSQL and Playwright suites: maker-checker, self-approval, expiry, replay, cross-tenant identity, audit update/delete/truncate refusal | `tests/`, `npm test`, `npm run test:pg`, `npm run test:e2e` |
| **Operational** | Can an administrator actually run the business with these controls? | A scripted walkthrough on the QA business: request a withdrawal, refuse self-approval, approve with step-up, see the audit row; correct a daily account; watch an approval expire | This document, §6 |
| **Business** | Do the numbers an owner reads match the movements that happened? | The QA ledger's derived totals reconciled against the branch and tenant reports, plus the audit trail for each movement | `docs/testing/` evidence pack, produced from the QA tenant only |

A capability is not reported as accepted on engineering evidence alone: the
operational walkthrough must reproduce it, and the business totals must agree.
The operational and business columns remain **not yet produced** for Phase 1;
the generator makes them repeatable but does not itself evidence them.

## 6. Demonstration script (operational evidence)

1. Sign in as QA administrator A (`qa-admin-a@demo.invalid`). Open
   **Susu → Withdrawals**.
2. Request a GH₵50 withdrawal on a customer with a GH₵60 balance. The request
   is held: the screen states that a second administrator must approve it.
3. Attempt to approve it as administrator A. The action is refused —
   self-approval is not a UI trick.
4. Sign in as administrator B (`qa-admin-b@demo.invalid`), open **Financial
   approvals**, approve with the password step-up. The posting appears once in
   the ledger.
5. Open the audit trail: one row, with the approver, the requester, the payload
   hash and the policy version ids.
6. Repeat the approval. The system refuses: the approval is consumed.
7. Correct a daily account as A. The correction is held until B approves it,
   and the applied figures are the snapshotted ones.
8. Age an approval past `expiresAt` in a *disposable* copy of the QA database.
   It cannot be approved or applied afterwards, and the requester must raise a
   new request.
9. Reconcile the branch totals against the ledger. They agree.

## 7. Credential safety

- The QA administrator's password hash is supplied by the owner through the
  environment or a secret manager and is never written into the repository,
  the seed output or a screenshot. Without it the accounts are unusable.
- Screenshots used in a demo are taken with the QA tenant only, and are
  checked for session tokens, email addresses and phone numbers before they
  leave the machine.
- The QA tenant is disabled (`status = SUSPENDED`) when it is not being used,
  so a stale demo login is not a standing door.

## 8. What the committed generator does

1. Refuses to run outside an explicit `QA_DEMO_CONFIRM`.
2. Refuses production, hosted providers and any non-loopback server host.
3. Creates or resets only tenant `QA-DEMO`, in one transaction, with a batch id.
4. Emits a summary of row counts and derived totals, which the business
   evidence pack then checks.
5. Never prints a password, a token or a session cookie.
6. Is covered by `tests/qa-demo-data.test.ts`, which asserts the gates, the
   dry run, the volume contract, idempotency and tenant-scoped reset on a
   disposable database.

## 9. Actual seed executed on 30 November 2026

The generator was run against the isolated PostgreSQL database `maacash_qa`,
not against local SQLite. Dry run first, then one apply, then a safe idempotent
re-run. Seed batch `QA-DEMO:standard:qa-demo-tenant`; tenant `qa-demo-tenant`.

Actual persisted counts: 5 locations, 12 users (2 administrators, 5 collectors,
5 workers/supervisors), 100 customers, 100 Susu accounts, 540 contributions
(520 active plus 20 seeded reversals), 60 withdrawals, 60 commissions, 20
remittances, 60 daily accounts, 15 discrepancies, 10 disputes, 6 seeded
approval rows and 900 audit rows. Re-running `--apply` reported `created: false`
with unchanged counts and totals.

The proposed 12 collectors, 3 administrators, 5 MoMo agents, 4 Susu products
and stress profile are not modelled by the current generator; they were not
fabricated. See `docs/testing/QA-PROVISIONING-AND-VERIFICATION-REPORT.md`.
