# MaaCash enterprise controls — Phase 1 independent re-audit and acceptance report

Programme: **BloomCore Secure Engineering & Real-World Quality Standard v1.0**
(`BC-SEC-STD-001`).
Re-audit date: **29 November 2026**.
Branch: `feat/maacash-enterprise-controls-phase0-phase1`.
Base: `main` @ `fcb4b0b9e4125a488beab712eabf910a42e57f50`.
Pull request: [#77](https://github.com/Delkay-byte/BloomCore-One/pull/77) —
**open, not merged**.

This report replaces the earlier Phase 1 report. It audits the implementation
that was already on the branch, corrects the defects it found, restores the
programme's canonical scorecard, and states an evidence-backed acceptance
decision. It does **not** start Phase 2.

---

## A. Findings

The re-audit tested the controls adversarially: it tried to post money without
a second person, tried to delete audit rows as the ordinary application role,
and checked every claim in the previous report against the code and the tests.
Findings are ordered by consequence, not by file.

| Id | Finding | Severity | Evidence before correction | Disposition |
| --- | --- | --- | --- | --- |
| F-A1 | Withdrawals and daily-account corrections posted with **zero** control rows when the tenant had no `FinancialControlPolicy`. The policy engine returned `requiredApprovals: 0`; `processWithdrawal` only consulted dual control when the evaluation happened to require it; `correctDailyAccount` had no maker-checker at all. | **Critical** | `evaluateControlPolicy` with an empty table; `processWithdrawal` guard on `requiresApproval`; `correctDailyAccount` had no call to `decideDualControl` | **Fixed.** Mandatory floor (B1). |
| F-A2 | An administrator who approved a withdrawal could also pay it whenever `requiresIndependentPayment` was false (for example, a tenant policy with zero approvals). The refusal was policy-dependent, not a property of the role. | **High** | `payWithdrawalRequest` checked the approver only inside `requiresIndependentPayment` | **Fixed.** Unconditional refusal before the claim (B2). |
| F-A3 | The one-administrator exception recorded an audit row but did not require a written reason in every path and did not notify anyone. "No second administrator" could therefore be a silent, unexplained event. | **High** | `recordSingleAdministratorExceptionTx` wrote only `FinancialApproval` + audit; no reason floor on the correction path; no notification | **Fixed.** Reason ≥ 10 characters, explicit policy switch, step-up, audit **and** a critical owner notification written with the posting (B3). |
| F-B1 | Audit authority was a transaction-local GUC, `maacash.audit_retention_purge='on'`. **Any role** can set a custom GUC, so the ordinary application role could delete audit rows by setting it first. The previous report's "append-only" claim rested on this. | **Critical** | `current_setting('maacash.audit_retention_purge')` in the trigger; the PG suite ran as the table owner | **Fixed.** Database-role authority, `maacash_audit_maintenance`, plus a security-definer purge routine (B4). |
| F-B2 | Retention deletion was not attributable and not transactional with its evidence. A GUC-scoped delete left no record of who purged what. | **High** | No `AuditRetentionRun`; delete was raw SQL | **Fixed.** `AuditRetentionRun` row, requested-by, cutoff, count; routine refuses an anonymous operator or a missing cutoff (B4). |
| F-B3 | The retention migration did not apply: a stray `(` and a missing `END;` made `20270116_audit_retention_authority` fail, so a fresh database could not reach the guarded state. | **Blocker** | `prisma migrate deploy` error at/near `DO` | **Fixed**; migration resolved as rolled back and re-applied; 83 migrations, no drift. |
| F-C1 | The Phase 1 report replaced the programme's canonical seventeen capabilities with a different taxonomy and awarded **GREEN to "audit trail integrity"** on that substituted slot. A reader would have concluded the audit capability was complete. | **High** (governance) | Previous report §F; old scorecard file | **Fixed.** Canonical framework restored; old assessment archived as history; canonical G is AMBER (B5, section E). |
| F-C2 | Migrations are dated `20261228`, `20261229`, `20270115`, `20270116` — after the programme date of 29 November 2026. | **Medium** | Directory names and `_prisma_migrations` timestamps | **Accepted with rationale.** They are timestamp-ordered, additive, and applied by name; a future date is not a control failure, but it is recorded so a reviewer is not surprised. |
| F-D1 | `tenantId` is nullable on money and audit tables. A row written with a NULL tenant escapes `@@unique([tenantId, referenceId])` because PostgreSQL treats NULLs as distinct. | **Medium** | Schema; no partial index or NOT NULL | **Open — FD-8.** The application never writes NULL for money; the database does not refuse it. |
| F-D2 | `src/lib/withdrawal-policy.ts` is a second approval vocabulary and still permits `requiredApprovals: 0` for customer withdrawal requests. The zero-approval branch calls `processWithdrawal`, which the mandatory floor now stops, so the payout does not post unapproved — but the request layer is not bound to the floor, and the "legacy" branch is dead code that should be retired. | **Medium** | `MAX_APPROVALS = 3`, default 0; `approveWithdrawalRequest` legacy branch | **Open — FD-3.** Phase 2. |
| F-D3 | The QA/demo generator was described in the test-data document but did not exist on the branch. | **Medium** | `docs/testing/QA-DEMONSTRATION-DATA.md`; no `scripts/demo` | **Fixed.** Committed and tested (section F). |
| F-E1 | The approvals screen could **not** apply a held withdrawal or daily-account correction. It asked the second administrator to verify their password **without the operation context** (withdrawal amount, account revision), so the step-up grant was for a different operation and every approval failed with "Reauthentication expired or does not match this operation." The e2e suite caught it: the money stayed pending, which is fail-closed but makes the control unusable. | **High** | `ApprovalsQueue.tsx` verify call; `listFinancialApprovals` row shape; e2e `correction.spec.ts`, `role-workflows.spec.ts` | **Fixed.** The row carries the context the owning operation binds to and the screen presents it; `tests/financial-maker-checker.test.ts` guards both shapes. |

Two claims in the previous report were **not** supported and are withdrawn:
that the audit trail was already "application-proof" (it was GUC-guarded), and
that one capability was GREEN (it was scored on the wrong taxonomy).

## B. Corrective changes

Only controls and their proofs were changed. No feature was added and no test
was weakened to make a gate pass.

| Id | Change | Files | Proof |
| --- | --- | --- | --- |
| B1 | **Mandatory second person.** `MANDATORY_APPROVAL_OPERATIONS = ["susu.withdrawal", "finance.daily_account.correct"]`; the floor raises `requiredApprovals` to at least 1, forces step-up, and contributes `baseline:mandatory-approval`. `validatePolicyDraft` refuses a draft below 1 for those operations. `correctDailyAccount` now enters the same decision path. | `src/lib/finance/control-policy.ts`, `src/lib/actions/daily-account.actions.ts` | `tests/finance-control-policy.test.ts` (floor cannot be configured away), `tests/financial-maker-checker.test.ts` ("requires an independent approval when the tenant has no policy rows at all"), `tests/pg-financial-corrections.test.ts` |
| B2 | **Approver cannot pay.** `payWithdrawalRequest` refuses the approver unconditionally, before the claim, and keeps the requester rule. | `src/lib/actions/withdrawal-control.actions.ts` | `tests/susu-phase-4.test.ts` ("pays once and refuses the approver and a repeat") |
| B3 | **Exception governance.** The sole-administrator route requires an owner-authored policy version, a reason of at least ten characters, step-up, a consumed `FinancialApproval` marked `exceptionUsed`, an append-only audit row, and a critical tenant notification. | `src/lib/security/dual-control.ts`, `src/lib/actions/susu-withdrawal.actions.ts` | `tests/financial-maker-checker.test.ts` (exception + notification), `tests/pg-withdrawal-concurrency.test.ts`, `tests/pg-financial-corrections.test.ts`, `tests/helpers/sole-admin.ts` |
| B4 | **Database-role audit authority.** `maacash_audit_maintenance` role; `maacash_audit_maintenance_member()`; guard and no-truncate triggers on both audit tables; `maacash_purge_audit_logs(cutoff, requested_by)` security-definer routine; `AuditRetentionRun`; grants revoked from `PUBLIC`. | `prisma/migrations/20270116_audit_retention_authority/`, `src/lib/audit-retention.ts`, `prisma/schema.prisma`, `prisma/schema-pg.prisma`, `docs/security/DATABASE-ROLE-MODEL.md` | `tests/pg-audit-append-only.test.ts` (as `maacash_app_test`), `tests/audit-retention-window.test.ts` |
| B5 | **Canonical scorecard restored.** Seventeen capabilities with their original letters and definitions; historical baselines quoted; superseded assessment archived; per-criterion evidence; crosswalk for newer technical areas. | `docs/audits/maacash-enterprise-5-of-5-scorecard.md`, `docs/audits/archive/`, `docs/audits/maacash-enterprise-phase-register.md` | Section E; archive banner |
| B6 | **QA/demo generator implemented** with dry-run default, environment and tenant identity checks, two profiles, idempotency, seed-batch identity, no plaintext credentials. | `scripts/demo/generate-qa-data.ts`, `tests/qa-demo-data.test.ts`, `docs/testing/QA-DEMONSTRATION-DATA.md`, `package.json` | Section F |
| B7 | **Tests aligned to the controls, not the reverse.** PG concurrency tests configure the owner-authored exception (with a reason) instead of weakening the floor; the QA reset opens the retention window before removing synthetic audit rows. | `tests/pg-withdrawal-concurrency.test.ts`, `tests/pg-financial-corrections.test.ts`, `tests/helpers/sole-admin.ts`, `scripts/demo/generate-qa-data.ts` | PG suite; `tests/audit-retention-window.test.ts` |
| B8 | **Approvals screen can post.** `ApprovalRow.stepUpContext` is resolved server-side (withdrawal amount and currency; daily-account revision) and passed to password verification, so the second administrator's grant matches the operation it approves. | `src/lib/security/dual-control.ts`, `src/components/susu/ApprovalsQueue.tsx`, `e2e/helpers.ts`, `e2e/role-workflows.spec.ts` | `tests/financial-maker-checker.test.ts` (two context tests); full e2e |

## C. Financial-control matrix

Full detail: `docs/security/FINANCIAL-CONTROL-MATRIX.md`. Machine-readable
twin: `src/lib/finance/money-operations.ts`, enforced by
`tests/money-operation-registry.test.ts`.

**Nine operations can move or rewrite money.** Five can be requested,
approved and applied by a second administrator today. Four of the nine have no
second-administrator application yet (commission reversal, branch transfer
request, branch transfer approval, balance declaration) — a policy can require
approval and the request is created, but the owning action keeps its own
lifecycle (**FD-1**, Phase 2).

**Two operations have a mandatory floor** that no policy can remove:
`susu.withdrawal` and `finance.daily_account.correct`. An empty
`FinancialControlPolicy` table means "no GH₵ ceiling", never "one person may
post".

**Decision flow**

1. Versioned, effective-dated policy rows are matched by scope
   (tenant/branch/actor); the strictest value wins on each dimension.
2. Amounts are integer pesewa; a value that cannot be converted exactly is
   refused, not rounded.
3. An unverifiable daily cap blocks the operation.
4. The mandatory floor is applied **after** the policy merge, so a permissive
   or absent draft cannot lower it.
5. If a second administrator is required and none exists, the operation blocks
   unless the owner-authored exception applies.

**Exception lifecycle:** owner-authored policy switch → written reason
(≥10 characters) → step-up → posting writes a consumed
`FinancialApproval` (`exceptionUsed`, `exceptionReason`, no `approvedBy`),
an append-only `finance.dual_control_exception` audit row, and one critical
tenant notification. It is visible, attributed and safe by default; it is not a
silent bypass.

**Single approver, always step-up, 24-hour expiry, single use.** The approver
must be a different user from the requester; self-approval and approver-pays
are refused in the service layer, not hidden in the UI. Consumption is atomic
with the posting.

## D. Audit-security proof

**The guard is a database role, not a setting.** The previous design trusted
`SET LOCAL maacash.audit_retention_purge='on'`, which any role can do. The
migration replaces it with membership of `maacash_audit_maintenance` and a
security-definer purge routine. Detail and grants:
`docs/security/DATABASE-ROLE-MODEL.md`.

**Exact role used by the proof:** `maacash_app_test` — `NOSUPERUSER`,
`NOLOGIN`, deliberately granted `SELECT, INSERT, UPDATE, DELETE, TRUNCATE` on
`AuditLog` and `PlatformAuditLog` (`tests/pg-audit-append-only.test.ts`
`ensureAppRole`). Every attempt runs inside a transaction that begins with
`SET LOCAL ROLE maacash_app_test`; the connection owner (`testuser`) never
executes the attempted statement. Granting the privileges on purpose is what
makes a refusal evidence of the trigger rather than of a missing grant.

| # | Attempt, as `maacash_app_test` | Result |
| --- | --- | --- |
| 1 | `UPDATE "AuditLog" SET action = ... WHERE id = ...` | **Refused**, `42501 insufficient_privilege`, message "audit rows are append-only"; row unchanged |
| 2 | `DELETE FROM "AuditLog" WHERE id = ...` | **Refused**, same error; count unchanged |
| 3 | `TRUNCATE TABLE "AuditLog"` | **Refused**, same error |
| 4 | `SET LOCAL maacash.audit_retention_purge = 'on'` then `DELETE` | **Refused**, same error — the old authority is powerless |
| 5 | ... then `TRUNCATE` | **Refused**, same error |
| 6 | `UPDATE`, `DELETE`, `TRUNCATE` on `PlatformAuditLog` | **Refused**, same error |
| 7 | Prisma `auditLog.update` / `auditLog.delete` through the app client | **Refused**, same error (the ORM is not an escape) |
| 8 | `SELECT maacash_purge_audit_logs(now()::timestamp(3) + interval '1 minute', 'qa')` | **Refused**, `permission denied for function maacash_purge_audit_logs` |
| 9 | `openAuditRetentionWindow` as the app role | **Refused** — "audit retention requires membership of the maacash_audit_maintenance role" |
| 10 | `DELETE` as `maacash_retention_member_test` — a **NOSUPERUSER** role granted membership of `maacash_audit_maintenance` | **Allowed**; proves the trigger honours role membership rather than only a superuser |
| 11 | `DELETE` as the table owner / superuser | **Allowed** — the documented boundary (**FD-6**), not claimed as protection |
| 12 | `SELECT current_user` after the transaction (pooled connection) | Owner (`testuser`), **not** `maacash_app_test` — authority does not leak across the pool |
| 13 | Purge as the owner, with cutoff and operator | **Allowed**; deletes both tables and writes an `AuditRetentionRun` (`requestedBy`, `cutoffAt`, `rowsDeleted`) |

**Boundary, stated not hidden:** the table owner and a superuser can disable a
trigger, and PostgreSQL reports `pg_has_role` true for a superuser on every
role — which is why the allowance proof uses a NOSUPERUSER member rather than
the database owner. That boundary is why capability G is AMBER and not GREEN. The role model
removes the *ordinary application role* from that set, which is the threat that
mattered; it does not claim to defeat a database administrator (**FD-6**).

## E. Canonical scorecard

Full criteria, evidence and crosswalk:
`docs/audits/maacash-enterprise-5-of-5-scorecard.md`. Historical baselines are
preserved (A4, B3, C3, D1, E2, F1, G3, H3, I3, J4, K4, L1 4, L2 3, M2, N2,
O1 3, O2 3). The substituted taxonomy and its GREEN are archived at
`docs/audits/archive/maacash-enterprise-5-of-5-scorecard-superseded-phase1.md`
and are not the programme record.

| Slot | Capability | Baseline | Current | Status |
| --- | --- | --- | --- | --- |
| A | Tenant isolation | 4 | 4 | AMBER |
| B | Branch accountability | 3 | 3 | AMBER |
| C | Separation of duties | 3 | **4** | AMBER |
| D | High-value thresholds / risk-based controls | 1 | 2 | **RED** |
| E | Evidence capture | 2 | 2 | **RED** |
| F | Policy versioning | 1 | **4** | AMBER |
| G | Audit trail completeness / integrity | 3 | 3 | AMBER |
| H | Remittance / payment reconciliation | 3 | **4** | AMBER |
| I | Discrepancy management | 3 | 3 | AMBER |
| J | Idempotency / payment integrity | 4 | 4 | AMBER |
| K | Concurrency-safe approvals | 4 | 4 | AMBER |
| L1 | Customer disputes | 4 | 4 | AMBER |
| L2 | Reversals | 3 | 3 | AMBER |
| M | Reporting / audit-pack readiness | 2 | 2 | **RED** |
| N | Institutional / regulatory readiness | 2 | 2 | **RED** |
| O1 | MoMo maturity | 3 | 3 | AMBER |
| O2 | Susu maturity | 3 | 3 | AMBER |

**0 GREEN, 13 AMBER, 4 RED — 54 / 85 criteria (63.5%).** Phase 1 improved C
(+1), F (+3) and H (+1). It did not create published thresholds (D), an
immutable evidence model (E), an audit-pack product (M) or institutional
artefacts (N); those remain the honest gaps.

## F. QA / demonstration generator

Specification and walkthrough: `docs/testing/QA-DEMONSTRATION-DATA.md`.
Implementation: `scripts/demo/generate-qa-data.ts`.

- **Dry run is the default.** `npm run demo:qa` prints the plan and writes
  nothing. `--apply` writes; `--reset` removes the synthetic tenant before
  writing.
- **Two independent gates.** `QA_DEMO_CONFIRM=CREATE_SYNTHETIC_DEMO_TENANT`
  and a database-target check: `NODE_ENV` must not be production, the
  `DATABASE_URL` must be SQLite or a loopback host, and a list of hosted
  providers (Neon, Render, Supabase, AWS, Azure, DigitalOcean, Railway, Fly,
  PlanetScale) is refused by host. After connecting, the tenant is
  re-verified by code **and** id: an existing `QA-DEMO` row must carry the
  expected name; every write is scoped to `qa-demo-tenant`.
- **Two profiles.** `standard`: 5 branches, 9 staff (2 administrators), 100
  customers, 520 net contributions over a 31-day cycle (reversals every 25th),
  60 withdrawals (55 completed, 3 pending, 2 rejected), 20 remittances (5 with
  variance), 60 daily accounts (12 corrected), 10 disputes, 15 discrepancies,
  6 approvals across pending/consumed/rejected/expired, 900+ audit rows.
  `small`: the compact walkthrough dataset.
- **Idempotent and identifiable.** A second apply changes nothing; every row
  carries the seed batch `QA-DEMO:<profile>:qa-demo-tenant`; reset removes
  only the synthetic tenant (including early disputes written without a
  tenant, identified by their `qa-demo-tenant` id prefix).
- **No credentials, no real PII.** Staff accounts get a random unusable hash
  unless the owner supplies `QA_DEMO_ADMIN_PASSWORD_HASH`; every account is
  flagged `forcePasswordReset`; names and phone numbers are synthetic.
- **Reset and the audit guard.** Reset opens the retention window before
  deleting the synthetic tenant's audit rows. On SQLite that is a no-op; on
  PostgreSQL a reset therefore needs the retention role, by design.
- **Tests:** `tests/qa-demo-data.test.ts` — 6/6: refuses without confirmation;
  refuses production/hosted/non-loopback; writes nothing on a dry run; creates
  the volume contract and derived totals; is idempotent; resets only the
  synthetic tenant.

## G. Verification

All commands ran on the branch, on 29 November 2026, against SQLite test
databases and the disposable PostgreSQL container only.

| Command | Exact result |
| --- | --- |
| `npm run typecheck` | **exit 0**, clean (run after the last code change) |
| `npm run lint` | **exit 0** — 0 errors, 219 pre-existing warnings |
| `npm test` | **exit 0** — **200 files, 2282 tests passed** (482.95 s) |
| `npm run build` | **exit 0** — compiled successfully (21 s), 24/24 static pages |
| `npm run test:pg` | **exit 0** — **18 files, 89 tests passed**; 83 migrations applied, no pending |
| `npm run db:migrate:status` | **up to date** — 83 migrations found; `migrate diff` reports "No difference detected" (exit 0) |
| `npm run test:e2e` | **exit 0** — **142 passed, 0 failed, 0 skipped** (12.0 m); the two specs that exposed the approvals-context defect were also run alone (8 passed) |
| `tests/qa-demo-data.test.ts` | 6/6 passing |
| `tests/pg-audit-append-only.test.ts` | 13/13: refused as `maacash_app_test` (including after the old GUC), allowed for a NOSUPERUSER member role, window refused without membership |

Notes on honesty of the numbers:

- The full unit suite was run four times. Each failure was diagnosed and
  corrected, not re-run until green:
  1. The new QA reset deleted synthetic audit rows **without opening the
     retention window** — a real finding, fixed in the generator, which is
     exactly what the guard exists to catch.
  2. The same guard then timed out at its 5 s default because it reads every
     source file; under a loaded suite that is IO-bound. Its timeout is now
     20 s and the assertion is unchanged.
  3. The cross-tab coordination test used a 50 ms probe window, too short for
     BroadcastChannel delivery on a loaded machine. The window is now 500 ms
     (close 2 s) and the assertions are unchanged; the file passed three
     consecutive isolated runs.
  The number recorded above is the final full run.
- A test that was skipped or mocked is never recorded as passing. No test was
  weakened: two timeouts were widened and one production guard was *added* to
  the generator.
- The first Playwright run produced two failures, both traced to one real
  defect (**F-E1**): the approvals screen issued the step-up grant without the
  operation context the grant is bound to, so nothing could be approved. The
  spec helper also learned to sign out before switching users. After the fix
  the two specs passed alone (8/8) and the full run passed 142/142 - no
  assertion was relaxed.
- Typecheck and lint were re-run after the approvals-context change; the
  numbers above are from those runs, not before them.

## H. Git record

- Original branch `feat/maacash3-location-subscription-privacy-agreements` is
  **preserved unmodified**; it was replayed, never rebased.
- No force-push, no history rewrite, no merge to `main`.
- Corrective work is committed on
  `feat/maacash-enterprise-controls-phase0-phase1`; the PR is updated, not
  merged.
- Commits on this branch (newest first):
  - `98af492` - `fix(maacash): close the Phase 1 control gaps found by the re-audit` (code, tests, migrations and this report)
  - `9f45104` - `docs(maacash): link Phase 1 report and register to PR #77`
  - `33bf295` - `feat(maacash): enforce maker-checker, tenant-scoped identity and append-only audit`
  - `c587115` - `test(maacash): verify the corrective fixes on Playwright and PostgreSQL`
  - `72cfa26` - `fix(maacash): generate location codes, exempt the demo tenant, and surface mandatory agreements`
- Base: `fcb4b0b` (`main` at the time of the audit). This documentation
  commit is deliberately separate and changes no code.

## I. Owner decisions required

These are business decisions. Engineering has deliberately not invented a
value, a limit or a policy.

**1. Threshold schedule (FD-2).** For each operation the owner must publish, or
explicitly decline, an amount ceiling and a daily cap. The engine already
supports `minAmountPesewa`, `maxAmountPesewa`, `dailyCumulativeLimitPesewa`,
`riskCategory` and tenant/branch/actor scope.

| Operation | What the owner decides | Scope | Consequence of no decision |
| --- | --- | --- | --- |
| `susu.withdrawal` | Ceiling above which a second administrator is mandatory; daily cap | Tenant, optionally branch | Mandatory floor still applies, but **no amount** triggers the stricter path |
| `susu.withdrawal.reverse` | Ceiling and daily cap for reversals | Tenant | Reversals are dual-control only if a policy says so |
| `susu.contribution.reverse` | Ceiling and daily cap | Tenant | As above |
| `susu.remittance.reverse` | Ceiling and daily cap | Tenant | As above |
| `susu.commission.reverse` | Ceiling | Tenant | Not second-admin-applicable yet (FD-1) |
| `finance.daily_account.correct` | Variance ceiling that needs a second administrator; daily cap | Tenant, optionally branch | Mandatory floor still applies; no variance threshold |
| `branch.transfer.create` / `branch.transfer.approve` | Transfer ceiling requiring approval | Tenant, branch | Not second-admin-applicable yet (FD-1) |
| `branch.balance.declare` | Declaration variance ceiling | Tenant, branch | Not second-admin-applicable yet (FD-1) |

**2. Accept or reject the carried defects.** FD-1 (four operations not
second-admin-applicable), FD-3 (second approval surface; zero-approval legacy
branch), FD-6 (superuser boundary), FD-7 (Phase-4 domain-approval bridge),
FD-8 (nullable tenantId escapes composite uniqueness).

**3. Approve the one-administrator exception policy text.** The mechanism is
built; the owner must decide whether any tenant may enable it, and must accept
that a critical notification is the only push signal.

**4. Accept the retention operator role holder.** `maacash_audit_maintenance`
must be granted only to the operator who runs retention; the application role
must never hold it.

**5. Accept the QA/demo reset semantics.** On PostgreSQL, a reset needs the
retention role; on SQLite it is a local no-op. The owner should confirm the
demo database is disposable.

## J. Verdict

**Phase 1: CONDITIONALLY ACCEPTED.**

The two critical defects are corrected and proved, not relabelled:

1. **No zero-control posting.** Withdrawals and corrections carry a mandatory
   second-person floor that no policy, empty table or permissive draft can
   remove; a missing second administrator blocks the posting unless the owner
   has authored a reasoned, step-up, audited and notified exception.
2. **No application-role audit deletion.** UPDATE, DELETE and TRUNCATE fail for
   `maacash_app_test` on both audit tables, including after setting the old
   GUC; retention is role-authorised, attributed and transactional.

The acceptance is **conditional** for reasons that are visible in the
scorecard, not hidden in this paragraph:

- **D is RED** because no owner threshold exists. The engine is ready; the
  numbers are an owner decision (section I).
- **E, M and N are RED.** Evidence is not immutable and no audit pack exists;
  those are Phase 4/5 deliverables and are not claimed.
- **G is AMBER.** The application role is stopped; the table owner is not.
- **C is AMBER.** Four operations still cannot be applied by a second
  administrator, and a second approval vocabulary remains.

**Conditions of acceptance:** (1) owner publishes or explicitly declines the
threshold schedule; (2) owner accepts the carried defects as Phase 2/4 work;
(3) the branch and PR are approved for review but **not merged** until the
owner has read this report; (4) no production migration is run without a
separate, rehearsed deployment decision.

If those conditions are met, the Phase 1 corrective work is acceptable as the
foundation for Phase 2. It is not acceptable to describe MaaCash as "5 of 5
complete": it is not, and the canonical scorecard says so.
