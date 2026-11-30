# SUPERSEDED — retained as the historical Phase 1 assessment

> This file is the Phase 1 assessment exactly as it was recorded before the
> independent re-audit restored the canonical seventeen-capability framework.
> It used a different taxonomy (A tenant isolation … O2 deployment safety) and
> is kept **verbatim** as the historical record. It is not current guidance
> and its GREEN for its "D. Audit trail integrity" slot does not transfer to
> the canonical framework. The current assessment is
> `docs/audits/maacash-enterprise-5-of-5-scorecard.md`.

# MaaCash enterprise 5-of-5 scorecard

Programme: **BloomCore Secure Engineering & Real-World Quality Standard v1.0**
(`BC-SEC-STD-001`). Guiding principle: *complete and connect the controls that
make MaaCash trustworthy.*

Branch: `feat/maacash-enterprise-controls-phase0-phase1` (from `origin/main`
`fcb4b0b9e4125a488beab712eabf910a42e57f50`).

Last reassessment: **end of Phase 1**. See
`docs/audits/maacash-enterprise-phase-register.md` for phase status.

---

## How to read this scorecard

- **Score** is the number of criteria passing, from 0 to 5, for the capability
  as defined below. **% criteria passed = score / 5.**
- **Status** is `GREEN` only when the score is 5/5 **and** 100% of criteria
  pass. `AMBER` is 3–4. `RED` is 1–2. `BLOCKED` means an external dependency
  prevents any progress (state it explicitly; difficulty is not a blocker).
- Every phase re-scores **all seventeen** capabilities, not only the ones the
  phase touched. A capability with no work this phase keeps its score and says
  so.
- **No inflation.** A criterion is only *passing* with evidence in this
  document: a file and symbol, or a named test. Claims without evidence are
  moved to *outstanding*.
- Historical note: the opening audit recorded the stages below on a different
  basis. The per-criterion checklists are fixed from Phase 1 onwards; earlier
  scores are quoted exactly as recorded and are not retro-fitted.

### The seventeen capabilities

| Slot | Capability | Initial | Current | % | Status |
| --- | --- | --- | --- | --- | --- |
| A | Tenant isolation and branch scoping | 4 | 4 | 80% | AMBER |
| B | Authentication, step-up and session integrity | 3 | 3 | 60% | AMBER |
| C | Financial dual control and maker-checker | 3 | 4 | 80% | AMBER |
| D | Audit trail integrity (append-only evidence) | 1 | 5 | 100% | GREEN |
| E | Offline capture and sync integrity | 2 | 2 | 40% | RED |
| F | Data lifecycle, retention and deletion | 1 | 2 | 40% | RED |
| G | Money math and ledger invariants | 3 | 3 | 60% | AMBER |
| H | Approvals queue and operator workflow | 3 | 3 | 60% | AMBER |
| I | Reconciliation and daily close | 3 | 3 | 60% | AMBER |
| J | Customer lifecycle, KYC and requests | 4 | 4 | 80% | AMBER |
| K | Notifications, messaging and consent | 4 | 4 | 80% | AMBER |
| L1 | Location capture and branch attribution | 4 | 4 | 80% | AMBER |
| L2 | Privacy notices and agreements | 3 | 3 | 60% | AMBER |
| M | Financial control policy and governance | 2 | 3 | 60% | AMBER |
| N | Reporting, exports and evidence packs | 2 | 2 | 40% | RED |
| O1 | Operations runbooks and incident response | 3 | 3 | 60% | AMBER |
| O2 | Deployment, migrations and environment safety | 3 | 3 | 60% | AMBER |

**Programme totals after Phase 1: 1 GREEN, 13 AMBER, 3 RED.** One capability
(D) reaches 5/5 with 100% verified acceptance. The remaining sixteen are not
at 5/5 and are not described as complete anywhere in this document.

---

## A. Tenant isolation and branch scoping

**Score 4 / 5 (80%) — AMBER.** Initial 3 → no change in count.

- **Passing:**
  - A1 Every tenant-scoped read filters by `tenantId` (`src/lib/tenant.ts`,
    `requireTenantAdminSusu`, `src/lib/branch-scope.ts`).
  - A2 Cross-tenant object access returns not-found, not forbidden, so the
    existence of another business's record is not disclosed
    (`tests/pg-offline-idempotency.test.ts` — foreign idempotency key returns
    404 and leaves the first tenant's record untouched).
  - A3 Financial reference identities are unique **per tenant** at the
    database level: `@@unique([tenantId, referenceId])` on `Contribution` and
    `Withdrawal`, `@@unique([tenantId, idempotencyKey])` on
    `OfflineTransaction` (`prisma/schema.prisma`, `prisma/schema-pg.prisma`,
    migration `20270115_enterprise_financial_controls`).
  - A5 Evidence: `tests/pg-tenant-scoped-identity.test.ts` (5 tests) proves two
    businesses can use the same reference and that a repeat inside one
    business is still refused, on real PostgreSQL.
- **Outstanding:**
  - A4 Branch attribution is not yet on **every** money-path audit row. It is
    present for withdrawals, daily-account corrections, contributions,
    remittance records and reversals; branch transfers, commission reversals
    and balance declarations are unaudited for this property (capability C5).
- **Files:** `prisma/schema.prisma`, `prisma/schema-pg.prisma`,
  `prisma/migrations/20270115_enterprise_financial_controls/migration.sql`,
  `src/lib/branch-scope.ts`, `src/lib/tenant.ts`.
- **Known defects:** composite unique indexes leave rows with `tenantId IS
  NULL` unprotected. The application never writes them for money operations;
  tests set the tenant rather than weakening the index.
- **Dependencies:** none. **Why not 5:** A4 is open.

## B. Authentication, step-up and session integrity

**Score 3 / 5 (60%) — AMBER.** Initial 3 → no change.

- **Passing:**
  - B1 Step-up grants are hashed, purpose-bound, target-bound and
    context-bound (`src/lib/security/step-up.ts`;
    `stepUpContextHash`, `claimStepUpGrant`).
  - B2 Financial mutations require step-up (`RATE_LIMITS.financeMutation`,
    `StepUpDeniedError`), including each approval decision.
  - B3 Session binding: a grant is tied to the session that requested it
    (`stepUpSessionBinding`).
- **Outstanding:** B4 platform-side step-up coverage for every privileged
  console action; B5 periodic re-verification report of live grants.
- **Files:** `src/lib/security/step-up.ts`, `src/lib/rate-limit.ts`.
- **Evidence:** `tests/financial-maker-checker.test.ts` (step-up required to
  approve), `tests/reauth.test.ts`, `tests/pg-dual-control.test.ts`.
- **Why not 5:** two criteria untested this phase; no new work, so the count
  stays at its initial 3.

## C. Financial dual control and maker-checker

**Score 4 / 5 (80%) — AMBER.** Initial 3 → **improved to 4**.

- **Criteria:**
  - C1 Withdrawals go through maker-checker. **Passing.**
    `processWithdrawal` evaluates the control decision, fingerprints the
    payload and calls `decideDualControl`; the posting consumes the approval
    in the same transaction (`src/lib/actions/susu-withdrawal.actions.ts`).
  - C2 Daily-account corrections go through maker-checker. **Passing.**
    `correctDailyAccount` snapshots the payload and requests an approval;
    `correctDailyAccountWithApproval` applies exactly the snapshotted figures
    (`src/lib/actions/daily-account.actions.ts`).
  - C3 One configurable threshold engine is authoritative for every money
    operation, with owner-published thresholds. **Outstanding.** The engine
    (`src/lib/finance/control-policy.ts`) covers all nine operations, but a
    second surface `src/lib/withdrawal-policy.ts` still governs
    customer-initiated withdrawal requests, four of the nine operations cannot
    yet be applied by a second administrator, and no GH₵ threshold has been
    published (an owner decision, deliberately not invented).
  - C4 Every money-affecting operation is inventoried with its risk, approval
    owner and expiry behaviour. **Passing.**
    `src/lib/finance/money-operations.ts` +
    `docs/security/FINANCIAL-CONTROL-MATRIX.md`.
  - C5 Maker-checker resists self-approval, replay, stale expiry and changed
    payload, verified on real PostgreSQL. **Passing.**
- **Completed this phase:** C1, C2, C4, C5, C6 (stable identities), C8
  (append-only audit).
- **Outstanding:** C3; branch attribution on every audit site (A4/C5 partial);
  branch-transfer reservation lifecycle evidence (C7 partial).
- **Files:** `src/lib/security/dual-control.ts` (`requestFinancialApproval`,
  `decideDualControl`, `consumeFinancialApproval`,
  `recordSingleAdministratorException`, `expireStaleFinancialApprovals`),
  `src/lib/finance/control-policy.ts`, `src/lib/finance/operation-fingerprint.ts`,
  `src/lib/actions/financial-approval.actions.ts`.
- **Evidence:** `tests/financial-maker-checker.test.ts` (11),
  `tests/daily-account-correction-approval.test.ts` (7),
  `tests/finance-control-policy.test.ts` (25),
  `tests/money-operation-registry.test.ts` (7),
  `tests/pg-withdrawal-concurrency.test.ts` (single post under a retried key).
- **Known defects:** an administrator holding only one of the Susu/MoMo
  modules cannot apply a withdrawal approval (deliberate: applying it needs
  both). The withdrawal form now resets its idempotency key when the customer,
  amount or notes change, so a changed intent is a new operation rather than a
  refused retry (fixed in Phase 1).
- **Dependencies:** owner decision on thresholds (C3). **Why not 5:** C3 is
  not met, and C5/A4 is partial.

## D. Audit trail integrity (append-only evidence)

**Score 5 / 5 (100%) — GREEN.** Initial 1 → **improved to 5**.

- **Criteria, all passing:**
  - D1 `UPDATE` and `DELETE` on `AuditLog` and `PlatformAuditLog` are refused
    by a database trigger, not by convention. Migration
    `20270115_enterprise_financial_controls` installs
    `AuditLog_append_only`, `AuditLog_no_truncate`,
    `PlatformAuditLog_append_only`, `PlatformAuditLog_no_truncate`.
  - D2 `TRUNCATE` is refused by the same guard.
  - D3 Deletion is possible only inside a transaction that opens the retention
    window (`SET LOCAL maacash.audit_retention_purge = 'on'`), implemented once
    in `src/lib/audit-retention.ts` (`AUDIT_PURGE_GUARD`,
    `openAuditRetentionWindow`). `SET LOCAL` cannot leak into the next request
    that reuses a pooled connection.
  - D4 Automated evidence: `tests/pg-audit-append-only.test.ts` (7 tests) proves
    update, delete, truncate and Prisma's own write path are refused, that the
    four triggers are enabled, and that the retention window is the only
    escape; `tests/audit-retention-window.test.ts` (4 tests) proves no
    application code deletes audit rows without opening the window.
  - D5 The threat model is documented honestly: this defeats application
    defects, a compromised application role and operator error, **not** a
    database superuser (`docs/security/FINANCIAL-CONTROL-MATRIX.md` §6).
- **Files:** `prisma/migrations/20270115_enterprise_financial_controls/migration.sql`
  (`maacash_audit_log_guard`, `maacash_audit_log_no_truncate`),
  `src/lib/audit-retention.ts`, `tests/pg-setup.ts`,
  `scripts/cleanup-test-data.ts`.
- **Known defects:** none open. A superuser can drop the trigger; that limit is
  stated rather than hidden and is not counted against the criterion.
- **Dependencies:** none. **Why 5:** every criterion has a passing test.

## E. Offline capture and sync integrity

**Score 2 / 5 (40%) — RED.** Initial 2 → no change.

- **Passing:** E1 an offline submission is idempotent per tenant
  (`OfflineTransaction.@@unique([tenantId, idempotencyKey])`); E2 a replayed
  sync does not double-post (`tests/pg-offline-idempotency.test.ts`).
- **Outstanding:** E3 conflict resolution when two devices capture the same
  day; E4 device clock skew bounds enforced on every field; E5 an operator
  view of unsynced value by branch.
- **Files:** `src/app/api/offline/*`, `src/lib/offline/*`,
  `src/lib/actions/susu-offline-sync-admin.ts`.
- **Evidence:** `tests/pg-offline-idempotency.test.ts`.
- **Why not higher:** the Phase 1 work only re-proved the identity property;
  E3–E5 remain open.

## F. Data lifecycle, retention and deletion

**Score 2 / 5 (40%) — RED.** Initial 1 → **improved to 2**.

- **Passing:** F1 the retention policy and its weekly owner runbook are
  documented (`docs/RETENTION_WEEKLY_OWNER_RUNBOOK.md`); F2 automated deletion
  is now forced through the audit retention window, so a purge cannot silently
  rewrite history (`src/lib/audit-retention.ts`, `scripts/cleanup-test-data.ts`).
- **Outstanding:** F3 legal hold; F4 subject erasure with evidence; F5 a
  retention evidence report produced from the database rather than from logs.
- **Files:** `src/lib/audit-retention.ts`, `scripts/cleanup-test-data.ts`,
  `docs/RETENTION_SCRIPT_VERIFICATION.md`.
- **Evidence:** `tests/audit-retention-window.test.ts`,
  `tests/pg-audit-append-only.test.ts`.
- **Why not higher:** the lifecycle itself (hold, erasure, evidence) is
  untouched; only the safety of deletion improved.

## G. Money math and ledger invariants

**Score 3 / 5 (60%) — AMBER.** Initial 3 → no change.

- **Passing:** G1 all monetary arithmetic is in integer pesewa
  (`toPesewaStrict`, `Math.round(x * 100)`); G2 contributions and withdrawals
  conserve value across allocation, commission and balance; G3 reversals are
  symmetric and reference the original row.
- **Outstanding:** G4 multi-currency or currency-change handling; G5 rounding
  behaviour under high-volume allocation proven with a property test.
- **Files:** `src/lib/finance/operation-fingerprint.ts`,
  `src/lib/actions/susu-contribution.actions.ts`,
  `src/lib/actions/susu-withdrawal.actions.ts`.
- **Evidence:** `tests/finance-control-policy.test.ts` (pesewa conversion,
  including that `1.005` rounds to `100`, not `101`), `tests/pg-susu.test.ts`.
- **Why not higher:** G4 and G5 are open and out of Phase 1 scope.

## H. Approvals queue and operator workflow

**Score 3 / 5 (60%) — AMBER.** Initial 3 → no change.

- **Passing:** H1 a financial approvals queue exists at
  `/susu/admin/approvals` (`src/app/susu/admin/approvals/page.tsx`,
  `ApprovalsQueue`, `listFinancialApprovals`); H2 approval requires step-up and
  a different administrator; H3 rejected and expired rows are shown as states
  rather than hidden.
- **Outstanding:** H4 the queue does not explain per-operation why an approval
  cannot be applied (the four non-executable operations), nor guide the
  requester through raising a new request after expiry; H5 no link from the
  queue to the policy version that produced the decision.
- **Files:** `src/app/susu/admin/approvals/page.tsx`,
  `src/components/susu/ApprovalsQueue.tsx`,
  `src/lib/actions/financial-approval.actions.ts`.
- **Evidence:** `tests/financial-maker-checker.test.ts` (rejection path, expiry
  path, self-approval denial).
- **Why not higher:** H4 and H5 are open; the queue works, its explanations do
  not yet.

## I. Reconciliation and daily close

**Score 3 / 5 (60%) — AMBER.** Initial 3 → no change.

- **Passing:** I1 reconciliation sessions, cases and adjustments exist
  (`src/lib/actions/susu-reconciliation.actions.ts`); I2 daily close and
  handover are audited; I3 discrepancies raise cases rather than auto-writing
  balances.
- **Outstanding:** I4 adjustment proposals do not yet pass through the unified
  control decision; I5 an end-to-end reconciled-to-ledger proof with real
  PostgreSQL fixtures.
- **Files:** `src/lib/actions/susu-reconciliation.actions.ts`,
  `src/lib/actions/susu-remittance.actions.ts`.
- **Evidence:** `tests/susu-reconciliation*.test.ts` (existing suite).
- **Why not higher:** I4 is the control gap that matters; Phase 1 did not
  touch it.

## J. Customer lifecycle, KYC and requests

**Score 4 / 5 (80%) — AMBER.** Initial 4 → no change.

- **Passing:** J1 customer creation and onboarding are tenant-scoped and
  audited; J2 portal access creation and password reset are audited and
  rate-limited; J3 withdrawal requests are recorded with a policy and an
  approval count; J4 customer reassignment between collectors preserves
  history.
- **Outstanding:** J5 identity-document verification state machine and evidence
  retention.
- **Files:** `src/lib/actions/susu-customer.actions.ts`,
  `src/lib/actions/susu-onboarding.actions.ts`,
  `src/lib/withdrawal-policy.ts`.
- **Evidence:** `tests/susu-customer*.test.ts`, `tests/susu.test.ts`.
- **Why not 5:** J5 is untouched and is the difference between a customer
  record and a verified customer.

## K. Notifications, messaging and consent

**Score 4 / 5 (80%) — AMBER.** Initial 4 → no change.

- **Passing:** K1 messaging preferences and consent challenges are recorded
  per customer; K2 outbox and delivery status are persisted; K3 templates are
  tenant-scoped; K4 every send is attributable to a consent decision.
- **Outstanding:** K5 a verified provider-delivery reconciliation report.
- **Files:** `src/lib/messaging/*`, `src/lib/actions/notification*.ts`.
- **Evidence:** existing messaging test suites.
- **Why not 5:** K5 is open.

## L1. Location capture and branch attribution

**Score 4 / 5 (80%) — AMBER.** Initial 4 → no change.

- **Passing:** L1 branch and location records are tenant-scoped; L2 location
  codes are unique per tenant and never rewritten on update (verified on real
  PostgreSQL in `tests/pg-corrective-fixes.test.ts`); L3 money rows keep the
  branch responsible at creation and are never rewritten by a later transfer;
  L4 branch membership is modelled separately from the branch itself.
- **Outstanding:** L5 reverse-geocoding accuracy and capture-time evidence for
  every collection point.
- **Files:** `prisma/schema.prisma` (`Location`, `SusuBranchMembership`),
  `src/lib/branch-scope.ts`.
- **Evidence:** `tests/pg-branch.test.ts`, `tests/pg-corrective-fixes.test.ts`.
- **Why not 5:** L5 is open.

## L2. Privacy notices and agreements

**Score 3 / 5 (60%) — AMBER.** Initial 3 → no change.

- **Passing:** L2.1 versioned privacy-notice acceptance is stored per customer
  and tenant, and a duplicate acceptance is rejected; L2.2 acceptance records
  cascade with the customer; L2.3 agreements are versioned rather than
  overwritten.
- **Outstanding:** L2.4 a documented re-consent campaign when a notice version
  changes in production; L2.5 a customer-facing record of what they accepted.
- **Files:** `src/lib/actions/susu-customer.actions.ts`,
  `prisma/schema.prisma` (privacy acceptance models).
- **Evidence:** `tests/pg-corrective-fixes.test.ts` (acceptance, duplicate,
  tenant scoping).
- **Why not 5:** L2.4 and L2.5 are open; the Phase 0 integration preserved
  behaviour, it did not extend it.

## M. Financial control policy and governance

**Score 3 / 5 (60%) — AMBER.** Initial 2 → **improved to 3**.

- **Criteria:**
  - M1 One versioned, effective-dated policy engine decides thresholds, daily
    caps and required approvers. **Passing.**
    `FinancialControlPolicy`, `resolveControlDecision`, strictest-wins across
    tenant/branch/actor scopes (`src/lib/finance/control-policy.ts`).
  - M2 Every change inserts a new version and supersedes the previous one;
    rows are never rewritten, and the change is audited
    (`finance.control_policy_changed`). **Passing.**
  - M3 Draft validation is explicit and there are no dead exports:
    `validatePolicyDraft`, `serializePolicyVersionIds`,
    `parsePolicyVersionIds`, `countActiveAdministrators` are all consumed and
    covered by `tests/finance-control-policy.test.ts`. **Passing.**
  - M4 An owner-facing screen to publish thresholds, with an owner decision
    schedule. **Outstanding.**
  - M5 Policy coverage of every operation, including the four the approval
    dispatcher cannot yet apply. **Outstanding.**
- **Completed this phase:** M1, M2, M3.
- **Outstanding:** M4, M5. **Dependencies:** the GH₵ thresholds are an owner
  decision; the system deliberately has no default.
- **Files:** `src/lib/finance/control-policy.ts`,
  `prisma/schema.prisma` (`FinancialControlPolicy`),
  `src/lib/finance/money-operations.ts`.
- **Evidence:** `tests/finance-control-policy.test.ts` (25 tests),
  `tests/money-operation-registry.test.ts` (7 tests).
- **Known defects:** with no policy rows the previous behaviour applies — a
  deliberate compatibility choice, which means an empty policy table is itself
  a decision.
- **Why not 5:** M4 and M5 are open.

## N. Reporting, exports and evidence packs

**Score 2 / 5 (40%) — RED.** Initial 2 → no change.

- **Passing:** N1 consolidated CSV export exists; N2 administrative exports are
  rate-limited and audited (`admin.export` step-up purpose).
- **Outstanding:** N3 an audit pack an external auditor can verify end to end;
  N4 evidence export that proves the append-only property rather than
  asserting it; N5 a scheduled pack for an owner review.
- **Files:** `src/lib/actions/susu-reporting.actions.ts`.
- **Evidence:** `tests/susu-reporting.test.ts`.
- **Why not higher:** **reserved for the final phase.** The audit pack is the
  Phase 5 productisation deliverable and is not claimed here.

## O1. Operations runbooks and incident response

**Score 3 / 5 (60%) — AMBER.** Initial 3 → no change.

- **Passing:** O1.1 incident response runbook; O1.2 owner manual security
  actions; O1.3 retention weekly owner runbook.
- **Outstanding:** O1.4 a runbook for a stuck financial approval (who may act,
  and how it is evidenced); O1.5 a drilled, dated incident exercise.
- **Files:** `docs/security/INCIDENT-RESPONSE-RUNBOOK.md`,
  `docs/security/OWNER_MANUAL_SECURITY_ACTIONS.md`,
  `docs/RETENTION_WEEKLY_OWNER_RUNBOOK.md`.
- **Why not higher:** O1.4 is the gap Phase 1 created (new approval states
  need an operator path) and is not yet written.

## O2. Deployment, migrations and environment safety

**Score 3 / 5 (60%) — AMBER.** Initial 3 → no change.

- **Passing:** O2.1 migrations are versioned and applied with
  `prisma migrate deploy`; O2.2 the disposable PostgreSQL target refuses to run
  destructive tests without `PG_TEST_CONFIRM=DISPOSABLE_TEST_DATABASE`
  (`scripts/pg-safety.mjs`); O2.3 schema drift is checked in CI-adjacent
  scripts.
- **Outstanding:** O2.4 a rehearsed, dated rollback drill on a clone; O2.5
  blue/green verification of a schema change with live traffic.
- **Files:** `prisma/migrations/*`, `scripts/prepare-pg-db.mjs`,
  `scripts/pg-safety.mjs`.
- **Evidence:** `db:migrate:status` on the disposable target reports no drift;
  `npm run test:pg` applies every migration before the suite runs.
- **Why not higher:** O2.4 and O2.5 are open, and no production change was
  made or claimed this phase.

---

## Programme rules

1. **GREEN requires 5/5 and 100%.** Nothing else is green.
2. **All seventeen are re-scored every phase.** A capability with no work keeps
   its score and states that explicitly.
3. **Evidence or it is outstanding.** Every passing criterion names a file and
   symbol or a test.
4. **Never weaken a control to make a test pass.** Tests were moved to set the
   tenant, not the index weakened; replay returns an honest refusal, not a
   cheerful duplicate.
5. **Never invent financial values.** No GH₵ threshold exists in code without
   an owner decision.

## Defects register (current, all capabilities)

| Id | Defect | Effect | Owner |
| --- | --- | --- | --- |
| FD-1 | Four money operations cannot be applied by a second administrator | Dual control is request-only for branch transfers, branch balance declarations and commission reversals | Phase 2 |
| FD-2 | No GH₵ threshold published | A tenant with two administrators still posts directly | Owner decision |
| FD-3 | `src/lib/withdrawal-policy.ts` remains a second approval surface | Two approval vocabularies for customer-initiated withdrawals | Phase 2 |
| FD-4 | ~~Withdrawal form keeps its idempotency key when amount, notes or customer change~~ | **Fixed in Phase 1**: the key resets when the customer, amount or notes change | Done |
| FD-5 | Branch attribution missing on branch-transfer, commission and balance-declaration audit rows | Those money rows cannot be filtered by branch from the audit trail | Phase 2 |
| FD-6 | Append-only guard does not defend against a database superuser | Documented limit, not a hidden one | Accepted |

## How this document is maintained

- Update it at the end of **every** phase, before the phase is reported as
  complete.
- Add the phase, the date, and the before/after score per capability to
  `docs/audits/maacash-enterprise-phase-register.md`.
- If a criterion cannot be evidenced, move it to outstanding. Do not move the
  number.