# MaaCash enterprise 5-of-5 scorecard — canonical seventeen capabilities

Programme: **BloomCore Secure Engineering & Real-World Quality Standard v1.0**
(`BC-SEC-STD-001`). Guiding principle: *complete and connect the controls that
make MaaCash trustworthy.*

Branch: `feat/maacash-enterprise-controls-phase0-phase1` (from `origin/main`
`fcb4b0b9e4125a488beab712eabf910a42e57f50`).

Reassessment: **Phase 1 independent re-audit, 29 November 2026.** Phase status:
`docs/audits/maacash-enterprise-phase-register.md`.

> **Framework restored.** The Phase 1 assessment had replaced the programme's
> canonical seventeen capabilities with a different taxonomy. This document
> restores the canonical list and definitions (A–O2) and re-scores every
> capability from evidence. The superseded assessment is preserved verbatim at
> `docs/audits/archive/maacash-enterprise-5-of-5-scorecard-superseded-phase1.md`
> as the historical record. Its GREEN does not transfer: canonical **G** is
> audit-trail completeness and integrity, and it is not GREEN.
>
> **Historical baselines are preserved exactly:** A 4, B 3, C 3, D 1, E 2,
> F 1, G 3, H 3, I 3, J 4, K 4, L1 4, L2 3, M 2, N 2, O1 3, O2 3. They are
> quoted, not retro-fitted. Where a score moved, the movement and its evidence
> are stated.

---

## Phase 2 reassessment (29 November 2026)

Branch: `feat/maacash-enterprise-controls-phase2`, stacked on the Phase 1
programme branch. Full narrative and verification:
`docs/reports/maacash-enterprise-controls-phase2-report.md`. The Phase 1
criteria and evidence below remain the historical record and are not rewritten.

| Slot | Capability | Baseline | Phase 1 | Phase 2 | Status | Phase 2 evidence / reason |
| --- | --- | ---: | ---: | ---: | --- | --- |
| A | Tenant isolation | 4 | 4 | 4 | AMBER | FD-8: 16 expression unique indexes on `COALESCE(tenantId, '__null_tenant__')`; proven on disposable PostgreSQL. `NOT NULL` production data audit outstanding. |
| B | Branch accountability | 3 | 3 | 4 | AMBER | FD-5: branch attribution on commission, transfer, declaration and reversal audit rows; inventory in section 8 of `FINANCIAL-CONTROL-MATRIX.md`. |
| C | Separation of duties | 3 | 4 | 4 | AMBER | All ten registry rows have a real owning action and queue dispatcher; independent approval for the eight non-floor operations remains owner-policy-gated. |
| D | High-value thresholds / risk-based controls | 1 | 2 | 2 | RED | Policy screen and threshold schedule exist; every GH₵ value is still an owner decision. No synthetic policy published. |
| E | Evidence capture | 2 | 2 | 3 | AMBER | Declaration evidence references, reconciliation source links, payload fingerprints on controlled operations. |
| F | Policy versioning | 1 | 4 | 4 | AMBER | Draft create/edit/publish with immutable published versions; operational publishing in the real QA app not verified. |
| G | Audit trail integrity | 3 | 3 | 4 | AMBER | Actor, branch, policy ids, fingerprint, amount, reason and outcome on the new money-path audit rows; append-only role boundary unchanged. |
| H | Remittance / payment reconciliation | 3 | 4 | 4 | AMBER | Reconciliation adjustments now proposed, approved and applied once; no real-session proof. |
| I | Discrepancy management | 3 | 3 | 4 | AMBER | Adjustment bound to discrepancy and source records; changed payload and stale approval refused. |
| J | Idempotency / payment integrity | 4 | 4 | 4 | AMBER | No regression; duplicate submission and replay tests green on SQLite and PostgreSQL. |
| K | Concurrency-safe approvals | 4 | 4 | 4 | AMBER | PG transfer-reservation and adjustment lifecycle tests green on a UTF8 loopback cluster. |
| L1 | Customer disputes | 4 | 4 | 4 | AMBER | No Phase 2 change. |
| L2 | Reversals | 3 | 3 | 4 | AMBER | Commission reversal is a compensating, uniquely linked, maker-checked entry. |
| M | Reporting / audit-pack readiness | 2 | 2 | 2 | RED | Audit Pack productisation reserved for Phase 5. |
| N | Institutional / regulatory readiness | 2 | 2 | 2 | RED | No pilot or independently verifiable institutional artefacts. |
| O1 | MoMo maturity | 3 | 3 | 3 | AMBER | No Phase 2 change. |
| O2 | Susu maturity | 3 | 3 | 4 | AMBER | Four previously inert operations can be requested, approved and applied through their owning actions. |

**Phase 2 totals: 0 GREEN, 14 AMBER, 3 RED — 60/85 criteria (70.6%).**
A later QA task provisioned a dedicated loopback PostgreSQL QA database and
ran the guarded generator there. Real maker/approver/worker sessions verified
all ten registry operations, including commission reversal, reconciliation
adjustment, branch-transfer approval, daily-account correction and withdrawal
reversal. External HTTPS deployment, cross-tenant live tests and owner
thresholds remain outstanding; business evidence is `NOT YET VALIDATED` for
every capability. No capability is GREEN on engineering or synthetic
operational evidence alone, and no score changed. Evidence:
`docs/testing/QA-PROVISIONING-AND-VERIFICATION-REPORT.md` and
`docs/testing/PHASE2-WORKFLOW-COMPLETION-REPORT.md`.

**Final Phase 2 operational addendum (30 November 2026).** Three remaining
lifecycles were then exercised in the same persistent `qa-demo-tenant` through
the running application, each with a maker session and a genuinely separate
approver session, and each was checked against the database afterwards:

- `branch.transfer.approve` — `TRF-20261130-41AA36` requested by
  `qa-admin-a` at 18:26:48 and approved by `qa-admin-b` at 21:06:28; the
  source float shows the 20.00 reservation (150.00 declared → 130.00
  available). The initiator's own approval attempt was refused by the server.
- `finance.daily_account.correct` — scenario `qa-demo-tenant-daily-scenario-001`
  corrected from closing cash 610.00 / commission 0.00 to 635.00 / 25.00 at
  revision 1; the approval recorded `expectedRevision 0` and a 2,500-pesewa
  effect, was consumed once by `qa-admin-b`, and the account balanced
  (`calculatedDifference` 0.00). The figures did not move while the request was
  pending.
- `susu.withdrawal.reverse` — `qa-demo-tenant-withdrawal-041` reversed at
  21:20:40 by `qa-admin-b`; one linked reversal row
  (`REV-W-efd2bc007f33a2ca`) restores the customer account to its pre-withdrawal
  total (contributions 100.00, signed withdrawals 0.00). A stale seeded approval
  whose target was already reversed was refused with "Only a completed
  withdrawal can be reversed" and left no new row.

Mobile layouts (390 × 844) were exercised for the approvals queue, its
confirmation panel, the commission-reversal request, the reconciliation
proposal, the transfer board and detail, the daily-account correction form and
the withdrawal-reversal dialogs: no document-level horizontal overflow, values
visible, dialogs inside the viewport. Full detail and the remaining usability
observations are in `docs/testing/PHASE2-FINAL-OPERATIONAL-ACCEPTANCE.md`.

Scores are **unchanged**: these runs are synthetic single-tenant operational
evidence, the ten owner thresholds are still unpublished, external HTTPS QA is
still unauthorised and business evidence remains `NOT YET VALIDATED`.

---

## How to read this scorecard

- **Score** is the number of the capability's five criteria that pass, 0–5.
  **% = score / 5.**
- **Status:** `GREEN` only at 5/5 with every criterion passing and evidenced;
  `AMBER` at 3–4; `RED` at 0–2; `BLOCKED` only for an external dependency
  (difficulty is not a blocker).
- A criterion passes only with **evidence in this document**: a file and
  symbol, a named test, or a recorded command result. Everything else is
  *partial* or *open*, and partial does not score.
- **No inflation.** No capability is described as complete unless it is 5/5.
  This reassessment awards **no GREEN**. Sixteen capabilities remain below
  5/5; the four REDs are the ones whose defining criterion is absent, not
  merely under-tested.

### Canonical capabilities

| Slot | Capability | Baseline | Current | % | Status |
| --- | --- | --- | --- | --- | --- |
| A | Tenant isolation | 4 | 4 | 80% | AMBER |
| B | Branch accountability | 3 | 3 | 60% | AMBER |
| C | Separation of duties | 3 | 4 | 80% | AMBER |
| D | High-value thresholds / risk-based controls | 1 | 2 | 40% | RED |
| E | Evidence capture | 2 | 2 | 40% | RED |
| F | Policy versioning | 1 | 4 | 80% | AMBER |
| G | Audit trail completeness / integrity | 3 | 3 | 60% | AMBER |
| H | Remittance / payment reconciliation | 3 | 4 | 80% | AMBER |
| I | Discrepancy management | 3 | 3 | 60% | AMBER |
| J | Idempotency / payment integrity | 4 | 4 | 80% | AMBER |
| K | Concurrency-safe approvals | 4 | 4 | 80% | AMBER |
| L1 | Customer disputes | 4 | 4 | 80% | AMBER |
| L2 | Reversals | 3 | 3 | 60% | AMBER |
| M | Reporting / audit-pack readiness | 2 | 2 | 40% | RED |
| N | Institutional / regulatory readiness | 2 | 2 | 40% | RED |
| O1 | MoMo maturity | 3 | 3 | 60% | AMBER |
| O2 | Susu maturity | 3 | 3 | 60% | AMBER |

**Programme totals after the Phase 1 re-audit: 0 GREEN, 13 AMBER, 4 RED,
54 / 85 criteria (63.5%).** The financial-control work moved C from 3 to 4,
F from 1 to 4 and H from 3 to 4. It did not create a threshold regime (D),
a complete evidence model (E), an audit-pack product (M) or institutional
readiness (N), and this document does not pretend otherwise.

---

## A. Tenant isolation

*Every read and write is confined to the authenticated tenant; another
business's record is indistinguishable from a missing one; the database, not
only the application, enforces the boundary.*

- **A1 — every tenant-scoped read filters by tenant.** **Passing.**
  `src/lib/tenant.ts` (`requireTenantAdminSusu`, `requireTenantContext`) and
  `src/lib/branch-scope.ts`; `tests/tenant-isolation.test.ts`,
  `tests/tenant-status-access.test.ts`.
- **A2 — cross-tenant access returns not-found.** **Passing.**
  `tests/pg-offline-idempotency.test.ts` (a foreign idempotency key returns
  404 and leaves the first tenant's row untouched).
- **A3 — identity uniqueness is per tenant at the database level.**
  **Passing.** `@@unique([tenantId, referenceId])` on `Contribution` and
  `Withdrawal`, `@@unique([tenantId, idempotencyKey])` on
  `OfflineTransaction` (`prisma/schema.prisma`,
  `prisma/schema-pg.prisma`, migration
  `20270115_enterprise_financial_controls`); `tests/pg-tenant-scoped-identity.test.ts`.
- **A4 — the composite uniques cannot be escaped by a null tenant.**
  **Open.** `tenantId` is nullable on `Contribution`, `Withdrawal` and
  several audit/ledger tables. In PostgreSQL a unique index treats NULLs as
  distinct, so a row written with `tenantId IS NULL` escapes
  `@@unique([tenantId, referenceId])`. The application never writes a null
  tenant for a money operation and the tests set the tenant rather than weaken
  the index, but the database does not refuse the bypass. This is a database
  invariant, not a UI preference; it is carried as **FD-8**.
- **A5 — tenant context is established once and cannot be overridden by a
  request body.** **Passing.** The session is read server-side
  (`src/lib/auth.ts`, `getSession`), no action accepts a tenant id from the
  client, and `tests/security-hardening.test.ts` covers forged tenant
  parameters.

**Score 4 / 5 (80%) — AMBER.** A4 is the open criterion. The capability is not
5/5 while a NULL-tenant row can defeat the uniqueness guarantee.

## B. Branch accountability

*Every money movement is attributable to the branch that owns it; staff are
scoped to their branch; a transfer preserves history instead of rewriting it.*

- **B1 — branch is recorded on money rows.** **Passing.** `branchId` on
  `Contribution`, `Withdrawal`, `CollectorRemittance`, `DailyAccount`
  (`locationId`); migration `20270115_enterprise_financial_controls`.
- **B2 — staff are scoped to their branch.** **Passing.**
  `src/lib/branch-scope.ts`; `tests/branch-scope.test.ts`,
  `tests/pg-branch.test.ts`, `tests/branch-actions.test.ts`.
- **B3 — every money-path audit row carries the branch.** **Open.** Present
  for withdrawals, corrections, contributions, remittances and reversals;
  absent for branch transfers, commission reversals and balance declarations
  (the same coverage gap carried as **FD-5**).
- **B4 — transfers preserve history.** **Passing.** `Withdrawal.branchId` is
  documented as "never rewritten by later transfers"; `tests/branch-transfers.test.ts`,
  `tests/pg-branch.test.ts`.
- **B5 — branch totals reconcile to the branch ledger.** **Open.** Reporting
  exists and is tenant/branch scoped, but no test reconciles a branch report's
  total against the underlying rows; the business-evidence level is not
  produced (see M).

**Score 3 / 5 (60%) — AMBER.** No change from baseline; the branch model is
sound, the audit completeness is not.

## C. Separation of duties

*No one person can propose, approve and post a financial movement; where a
second person does not exist, the exception is explicit, owner-authorised,
reasoned, step-up-authenticated, audited and notified.*

- **C1 — withdrawals need a second administrator or a governed exception.**
  **Passing.** `processWithdrawal` evaluates the control decision; the
  mandatory floor (`MANDATORY_APPROVAL_OPERATIONS`) cannot be removed by any
  policy draft; `tests/financial-maker-checker.test.ts`,
  `tests/susu-phase-4.test.ts`, `tests/pg-dual-control.test.ts`.
  The approvals screen presents the same step-up context the operation binds
  to (withdrawal amount, account revision), so a held item can actually be
  applied by a second administrator; e2e `correction.spec.ts` and
  `role-workflows.spec.ts`.
- **C2 — daily-account corrections need the same.** **Passing.**
  `correctDailyAccount` / `correctDailyAccountWithApproval`;
  `tests/daily-account-correction-approval.test.ts`,
  `tests/pg-financial-corrections.test.ts`.
- **C3 — one authoritative threshold engine for every operation.** **Open.**
  `src/lib/finance/control-policy.ts` covers the nine `FINANCIAL_OPERATIONS`,
  but `src/lib/withdrawal-policy.ts` (`MAX_APPROVALS = 3`) is still a second
  approval surface for customer withdrawal requests, and four of the nine
  operations cannot yet be applied by a second administrator (**FD-1**,
  **FD-3**).
- **C4 — self-approval is refused and an approver cannot also pay.**
  **Passing.** `decideDualControl` refuses self-approval;
  `payWithdrawalRequest` refuses the approver unconditionally, before the
  claim, not only when `requiresIndependentPayment` happens to be true
  (`src/lib/actions/withdrawal-control.actions.ts`),
  `tests/susu-phase-4.test.ts` ("pays once and refuses the approver and a
  repeat").
- **C5 — the one-administrator exception is governed.** **Passing.** It needs
  an owner-authored policy version with
  `allowSingleAdministratorException`, a written reason of at least ten
  characters, step-up authentication, and it writes an audit row plus an owner
  notification (`src/lib/finance/control-policy.ts`,
  `src/lib/actions/susu-withdrawal.actions.ts`,
  `tests/helpers/sole-admin.ts`). The floor cannot be removed: a policy draft
  with `requiredApprovals < 1` for a mandatory operation is rejected.
- **Known gap (carried):** the exception is a policy switch on the tenant; it
  is not yet time-boxed or automatically re-reviewed. That is FD-2 territory
  and is not scored as passing.

**Score 4 / 5 (80%) — AMBER.** Baseline 3 → 4: the mandatory floor, the
approver-cannot-pay rule and the governed exception are the improvement. C3
keeps it below 5.

## D. High-value thresholds / risk-based controls

*The owner publishes GH₵ thresholds per operation and risk band; one engine
applies them everywhere; the values are a recorded owner decision.*

- **D1 — owner-published thresholds exist per operation.** **Open.** No
  GH₵ threshold has been published or recorded; the engine defaults to zero
  and the mandatory floor, and the report deliberately does not invent values
  (**FD-2**).
- **D2 — the engine supports amount bands, risk categories and daily
  cumulative limits.** **Passing.** `evaluateControlPolicy`,
  `resolveControlDecision` (`minAmountPesewa`, `maxAmountPesewa`,
  `dailyCumulativeLimitPesewa`, `riskCategory`);
  `tests/finance-control-policy.test.ts`.
- **D3 — the same thresholds are enforced on every surface.** **Open.** Two
  surfaces exist (C3); customer withdrawal requests do not consult the same
  engine with the same values.
- **D4 — elevated risk forces step-up and the stricter number.** **Passing.**
  `evaluateControlPolicy` floors step-up for mandatory operations and
  strictest-wins merging; `tests/finance-control-policy.test.ts`.
- **D5 — each threshold is traceable to an owner decision.** **Open.** There
  is no decision record to trace because there are no values.

**Score 2 / 5 (40%) — RED.** Baseline 1 → 2: the engine is real (D2, D4). The
capability's defining artefact — published thresholds — does not exist, so it
cannot be AMBER. This is an owner decision, not an engineering one, and it
blocks the Phase 1 verdict from being unconditional.

## E. Evidence capture

*What proves a movement — payload snapshot, references, receipt, device and
time — is captured at the point of action, and cannot be quietly changed
later.*

- **E1 — approvals capture the exact payload.** **Passing.**
  `payloadHash` and `payloadSnapshot` on `FinancialApproval`; the applied
  correction uses the snapshot, not live fields
  (`tests/daily-account-correction-approval.test.ts`).
- **E2 — payment evidence is mandatory on every path.** **Open.** The schema
  carries `paymentMethod`, `paymentReference`, `paidAt`, `evidenceRef`,
  and the payment action records them; there is no database constraint or test
  that every paid withdrawal has a reference and an evidence reference.
- **E3 — contributions capture channel, device and time.** **Passing.**
  `Contribution.channel`, `recordedDeviceId`, `capturedAt`,
  `collectionDate` (server posting time, explicitly not client-supplied);
  `tests/offline-isolation.test.ts`, `tests/offline-momo-drafts.test.ts`.
- **E4 — captured evidence is immutable.** **Open.** Audit rows are
  append-only (G1), but financial rows are not: a withdrawal or contribution
  row can be updated by the application role. Reversal is append-only; edit is
  not. No trigger refuses a financial-row update.
- **E5 — a per-transaction evidence bundle can be exported.** **Open.** No
  route produces "this movement + its approval + its audit rows + its
  evidence" as one verifiable artefact; the audit-pack work in M is its
  natural home.

**Score 2 / 5 (40%) — RED.** Baseline 2 → 2. E1 and E3 are genuine; the
capability is about provable evidence, and E4/E5 are absent.

## F. Policy versioning

*Rules are versioned and effective-dated, never rewritten; every decision
names the exact versions that produced it.*

- **F1 — policies are versioned and effective-dated.** **Passing.**
  `FinancialControlPolicy` (`version`, `effectiveFrom`, `effectiveTo`,
  `status`); migration `20270115_enterprise_financial_controls`.
- **F2 — decisions record the policy versions used.** **Passing.**
  `policyVersionIds` on `FinancialApproval` and `Withdrawal`; the mandatory
  floor contributes a synthetic `baseline:mandatory-approval` rule so the
  decision is still explainable when no row exists.
- **F3 — a change inserts a new version with author and reason.** **Passing.**
  `createControlPolicyVersion` sets `superseded` on the previous row and
  writes the new one; `validatePolicyDraft` rejects impossible drafts;
  `tests/finance-control-policy.test.ts`.
- **F4 — an old decision can be reconstructed exactly.** **Passing.**
  Versions are never deleted or rewritten; the stored version ids resolve to
  the immutable rows.
- **F5 — a policy change itself needs a second person.** **Open.** The owner
  administrator can change the policy alone. For a control that can relax a
  branch rule, that is a separation-of-duties gap (contributing to C3).

**Score 4 / 5 (80%) — AMBER.** Baseline 1 → 4. This is the clearest gain of
Phase 1: versioning is real, tested and used by the decision path.

## G. Audit trail completeness / integrity

*The trail is append-only at the database, attributable, complete for every
money path, and tamper-evident.*

- **G1 — `AuditLog` and `PlatformAuditLog` refuse UPDATE, DELETE and
  TRUNCATE at the database, for the ordinary application role.**
  **Passing.** Migration `20270116_audit_retention_authority`, triggers and
  guard functions; `tests/pg-audit-append-only.test.ts` runs as
  `maacash_app_test` (NOSUPERUSER) and attempts update, delete, truncate, the
  GUC-then-delete path, and a Prisma write, on both tables.
- **G2 — retention deletion is a DB-role-authorised, attributed routine, not
  a GUC.** **Passing.** `maacash_purge_audit_logs` checks
  `pg_has_role(current_user, 'maacash_audit_maintenance', 'member')`, refuses
  an anonymous operator or missing cutoff, deletes both tables and inserts an
  `AuditRetentionRun` row; the application role is refused
  (`tests/pg-audit-append-only.test.ts`, `tests/audit-retention-window.test.ts`).
  `docs/security/DATABASE-ROLE-MODEL.md` records the boundary, including the
  table-owner/superuser caveat.
- **G3 — every money path writes an audit row.** **Open.** Contributions,
  withdrawals, corrections, remittances and reversals do; branch transfers,
  commission reversals and balance declarations do not (**FD-5**).
- **G4 — audit rows carry actor, role, tenant and branch.** **Passing** for
  actor, role and tenant (`AuditLog.actorName`, `actorRole`, `actorType`,
  `userId`, `tenantId`; `tests/audit-actor-attribution.test.ts`). Branch is
  the B3 gap and is scored there, not twice.
- **G5 — the trail is tamper-evident (hash chain / external anchor).**
  **Open.** Triggers stop the application role; they do not stop the table
  owner, who can disable a trigger. That boundary is documented, not
  eliminated, and there is no hash chain or external anchor.

**Score 3 / 5 (60%) — AMBER.** Baseline 3 → 3. G1/G2 are now genuinely
database-enforced and proven as the application role, which is a substantial
correction; G3/G5 keep it at 3. **The audit capability is not GREEN**, and the
superuser/owner boundary means it cannot be described as tamper-proof.

## H. Remittance / payment reconciliation

*What a collector says they collected, what they handed over, and what the
ledger recorded are reconciled, with every variance visible.*

- **H1 — expected, declared and verified amounts are separate fields.**
  **Passing.** `CollectorRemittance.expectedAmount`, `remittedAmount`,
  `variance`, `status`; `tests/reconciliation-liquidity.test.ts`.
- **H2 — the variance is computed and stored, not inferred in a screen.**
  **Passing.** `variance` on the remittance row; discrepancy rows carry
  `expectedAmount`, `declaredAmount`, `receivedAmount`, `variance`.
- **H3 — remittances link to the contributions they settle.**
  **Passing.** `RemittanceContribution` join rows; the demo generator writes
  them and the ledger arithmetic in `tests/qa-demo-data.test.ts` depends on
  them.
- **H4 — customer payments reconcile to requests and evidence.** **Open.**
  A paid withdrawal records its reference, but no reconciliation report or
  test compares paid withdrawals to approved requests and evidence.
- **H5 — a variance becomes a managed discrepancy.** **Passing.**
  `RemittanceDiscrepancy` rows are created with a reason and status;
  `tests/evidence-dispute-sla.test.ts`.

**Score 4 / 5 (80%) — AMBER.** Baseline 3 → 4: H3's linkage is now real and
exercised. H4 keeps it below 5.

## I. Discrepancy management

*A variance is owned, investigated, evidenced, resolved by someone with
authority, and remains visible until it is.*

- **I1 — discrepancies have a lifecycle and an owner.** **Passing.**
  `RemittanceDiscrepancy.status`, `responsibleParty`,
  `resolutionActorId`, `resolutionAt`, `resolutionNotes`.
- **I2 — resolution requires an actor, a time and a note.** **Passing.**
  The same fields are written together by the resolution action; a bare status
  change does not satisfy the service contract.
- **I3 — ageing and due dates are enforced.** **Open.** There is no due-date
  field on `RemittanceDiscrepancy` and no breach report; the anomaly
  investigation model has `dueAt`, but the remittance discrepancy path does
  not use it.
- **I4 — a discrepancy links to the correction or reversal that closed it.**
  **Passing.** `AnomalyInvestigation.linkedCorrectionType` /
  `linkedCorrectionId`; `tests/evidence-dispute-sla.test.ts`.
- **I5 — open discrepancies are reported to the owner.** **Open.** They appear
  in lists, but there is no periodic report or ageing summary with an owner
  recipient.

**Score 3 / 5 (60%) — AMBER.** Baseline 3 → 3.

## J. Idempotency / payment integrity

*A retry posts once; the same key with different money is refused; keys are
tenant-scoped; concurrent posting cannot double-spend.*

- **J1 — money writes carry an idempotency key.** **Passing.**
  `referenceId` on `Contribution`/`Withdrawal`, `idempotencyKey` on
  `OfflineTransaction`, `requestKey` on `FinancialApproval`.
- **J2 — same key + same payload returns the original; different payload is
  refused.** **Passing.** `payloadFingerprint`;
  `tests/pg-offline-idempotency.test.ts`,
  `tests/pg-withdrawal-concurrency.test.ts` (retried withdrawal posts once).
- **J3 — a payment cannot be made twice under concurrency.** **Open.** The
  posting race is proven (`tests/pg-withdrawal-concurrency.test.ts`); the
  *payment claim* (`payWithdrawalRequest`) is proven sequentially in
  `tests/susu-phase-4.test.ts` but not with two concurrent payers on
  PostgreSQL.
- **J4 — concurrent posting cannot overdraw or double-post.** **Passing.**
  `tests/pg-withdrawal-concurrency.test.ts` (two simultaneous withdrawals,
  one succeeds, balance stays non-negative), `tests/pg-financial-corrections.test.ts`
  (one concurrent correction).
- **J5 — keys are unique per tenant, not globally.** **Passing.**
  `tests/pg-tenant-scoped-identity.test.ts`.

**Score 4 / 5 (80%) — AMBER.** Baseline 4 → 4: J1/J2/J4/J5 are solid; the
missing concurrent *payment* proof leaves J3 open.

## K. Concurrency-safe approvals

*An approval is consumed exactly once, inside the transaction that posts the
money; a second decision loses; expiry is enforced at decision and at
consumption.*

- **K1 — consumption is atomic with the posting.** **Passing.**
  `consumeFinancialApproval` inside the posting transaction;
  `tests/financial-audit-atomicity.test.ts`.
- **K2 — two simultaneous decisions cannot both win.** **Passing.**
  `tests/pg-dual-control.test.ts` ("consumes an approved request exactly once
  under concurrent claims").
- **K3 — the state machine cannot skip a step.** **Passing.**
  `pending → approved → consumed`; consumption requires `approved`
  (`src/lib/security/dual-control.ts`).
- **K4 — expiry is enforced at decision and at consumption.** **Passing.**
  `tests/pg-dual-control.test.ts` ("refuses an expired approval"),
  `tests/financial-maker-checker.test.ts`.
- **K5 — a replay after consumption is distinguishable from a first
  decision.** **Open.** The second attempt is refused (safe), but as a generic
  failure rather than "already consumed, here is the result"; callers cannot
  tell "done" from "rejected" without reading status.

**Score 4 / 5 (80%) — AMBER.** Baseline 4 → 4.

## L1. Customer disputes

*A customer complaint is taken in, tracked, investigated, resolved with a
reason and an actor, linked to any correction, and the customer is told the
outcome.*

- **L1.1 — intake has a stable reference and a subject.** **Passing.**
  `CustomerDispute.reference`, `subjectType`, `subjectId`,
  `subjectReference`, `subjectAmount`,
  `@@unique([tenantId, reference])`; `tests/customer-disputes.test.ts`.
- **L1.2 — the lifecycle covers open, review, upheld and declined.**
  **Passing.** `status` plus resolution fields; `tests/customer-disputes.test.ts`.
- **L1.3 — resolution records actor, time and note.** **Passing.**
  `resolutionById`, `resolvedAt`, `resolutionNote`.
- **L1.4 — the customer is notified of the outcome.** **Open.** Notifications
  exist for financial approvals; there is no evidenced customer-outcome
  message for a dispute.
- **L1.5 — a dispute links to the correction or reversal that resolved it.**
  **Passing.** `linkedCorrectionType` / `linkedCorrectionId` (evidence
  dispute SLA path).

**Score 4 / 5 (80%) — AMBER.** Baseline 4 → 4.

## L2. Reversals

*A reversal is a new, reasoned, authorised row; the original is preserved; a
reversal cannot itself be quietly reversed.*

- **L2.1 — reversal is append-only.** **Passing.** `reversalOfId @unique` on
  `Contribution` and `Withdrawal`; the original row keeps its values and
  only gains `reversedAt`.
- **L2.2 — a reversal carries actor, reason and time.** **Passing.** The
  reversal row carries its notes and `createdAt`, and the audit entry names
  the actor and the reason; `tests/financial-corrections.test.ts`,
  `tests/branch-transfers.test.ts` (remittance reversal reason).
- **L2.3 — a reversal-of-a-reversal is refused.** **Open.** `reversalOfId`
  is unique per original, so a row cannot be reversed twice, but nothing
  refuses reversing the reversal row.
- **L2.4 — a reversal needs approval.** **Passing** for withdrawals through
  the approvals queue (`susu.withdrawal.reverse`); `tests/financial-maker-checker.test.ts`.
  The four operations in **FD-1** remain outside second-administrator
  application.
- **L2.5 — reversals are reported and reconciled.** **Open.** No reversal
  report or reconciliation test.

**Score 3 / 5 (60%) — AMBER.** Baseline 3 → 3.

## M. Reporting / audit-pack readiness

*Reports reconcile to the ledger; an audit pack can be produced for a period
and is immutable and verifiable.*

- **M1 — tenant and branch reports derive from ledger rows.** **Passing.**
  `tests/consolidated-reporting.test.ts`, `tests/susu-reporting.test.ts`,
  `tests/performance-report.test.ts`.
- **M2 — an audit pack (movements + approvals + audit rows + evidence)
  exists.** **Open.** CSV exports exist (`tests/csv-export.test.ts`,
  `tests/susu-guide-and-export.test.ts`) but no pack binds the four evidence
  classes together for a period.
- **M3 — a report total is reconciled to the ledger in a test.** **Open.**
  No such test; the demo generator's arithmetic is a start, not a report
  reconciliation.
- **M4 — report access is tenant-scoped.** **Passing.**
  `src/lib/tenant.ts` on report routes; `tests/tenant-isolation.test.ts`.
- **M5 — an export is immutable and hash-verifiable.** **Open.** Exports are
  generated files with no digest or signature.

**Score 2 / 5 (40%) — RED.** Baseline 2 → 2.

## N. Institutional / regulatory readiness

*The business can answer a bank, a regulator or a due-diligence reviewer with
artefacts: reports, retention, privacy, and controlled access to the record.*

- **N1 — regulatory reporting templates (BoG/ghost scheme) exist.**
  **Open.** No template or mapping is evidenced.
- **N2 — retention is documented and enforced.** **Passing.** The audit
  retention runbook and the DB-role purge routine
  (`docs/security/DATABASE-ROLE-MODEL.md`,
  `20270116_audit_retention_authority`, `tests/audit-retention-window.test.ts`).
  The schedule is manual by design; the *mechanism* is enforced.
- **N3 — privacy notices and acceptance are versioned.** **Passing.**
  Migration `20261229_customer_privacy_notice_acceptance`;
  `tests/agreement-privacy-notices.test.ts`,
  `tests/messaging-consent.test.ts`.
- **N4 — a regulator can be given read-only, time-boxed access to the
  record.** **Open.** No such role or export exists.
- **N5 — an institutional due-diligence pack exists.** **Open.** Depends on
  M2 and N1.

**Score 2 / 5 (40%) — RED.** Baseline 2 → 2.

## O1. MoMo maturity

*Mobile-money is modelled as a ledger with float, commissions, reconciliation
and dispute handling — not as a note on a cash row.*

- **O1.1 — MoMo transactions are typed and reversible.** **Passing.**
  `MomoTransaction` (`direction`, `status`, `reversalOf` /
  `reversesTransactionId`); `tests/momo-ledger.test.ts`.
- **O1.2 — float and commission are accounted for.** **Passing.**
  Daily-account MoMo float fields; `tests/momo.test.ts`.
- **O1.3 — provider statements are imported and reconciled.** **Open.**
  Internal reconciliation exists (`tests/momo-reconciliation.test.ts`,
  `tests/momo-two-day-reconciliation.test.ts`), but no provider statement
  import.
- **O1.4 — MoMo cash reconciles into the daily account.** **Passing.**
  `tests/momo-two-day-reconciliation.test.ts`.
- **O1.5 — MoMo disputes and chargebacks are managed.** **Open.** Customer
  disputes cover contributions, not provider chargebacks.

**Score 3 / 5 (60%) — AMBER.** Baseline 3 → 3.

## O2. Susu maturity

*The Susu product itself is complete: cycles, contributions, withdrawals,
commission, collector assignment, remittance and closure.*

- **O2.1 — cycle, account, contribution and withdrawal model.** **Passing.**
  `tests/susu-phase-3.test.ts`, `tests/susu-phase-4.test.ts`,
  `tests/susu-phase-5.test.ts`, `tests/susu-phase-7.test.ts`.
- **O2.2 — first-withdrawal commission rule.** **Passing.**
  `Commission.triggeredBy = first_withdrawal`,
  `tests/susu-phase-4.test.ts`.
- **O2.3 — collector assignment and remittance.** **Passing.**
  `CollectorCustomerAssignment` (`activeAccountKey @unique`),
  `CollectorRemittance`; `tests/reconciliation-liquidity.test.ts`.
- **O2.4 — cycle closure and rollover.** **Open.** No evidenced cycle-close
  runbook or rollover test.
- **O2.5 — maturity scenarios: dormancy, exit, balance declaration.**
  **Open.** Balance declarations exist in the domain but are not audited
  (B3) and not evidenced end-to-end.

**Score 3 / 5 (60%) — AMBER.** Baseline 3 → 3.

---

## Traceability crosswalk — newer technical areas

The programme added technical areas that the canonical seventeen do not name
directly. They are not extra capabilities; each is scored inside the canonical
slot that owns the outcome. This crosswalk prevents a technical area from
being reported as "done" outside the framework.

| Newer technical area | Canonical home | Where it is evidenced | Status |
| --- | --- | --- | --- |
| Offline capture, sync and device evidence | E3, J1/J2/J4 | `tests/offline-isolation.test.ts`, `tests/pg-offline-idempotency.test.ts`, `tests/offline-momo-drafts.test.ts` | Partial (E4 open) |
| Location capture / branch attribution | B1–B4 | `src/lib/branch-scope.ts`, `tests/pg-branch.test.ts` | Partial (B3 open) |
| Customer privacy notices and agreement acceptance | N3 | migration `20261229_customer_privacy_notice_acceptance`, `tests/agreement-privacy-notices.test.ts` | Passing |
| Notification and messaging consent | N3, L1.4 | `tests/messaging-consent.test.ts` | Partial (L1.4 open) |
| Database role authority for audit retention | G1, G2 | `20270116_audit_retention_authority`, `tests/pg-audit-append-only.test.ts` | Passing (within G's boundary) |
| Superuser / table-owner boundary | G5, N2 | `docs/security/DATABASE-ROLE-MODEL.md` | Documented, not eliminated |
| Deployment, migration and environment safety | F1/F3 (versioned change), N5 | `prisma/migrations/`, `scripts/pg-safety.mjs`, `npm run db:migrate:status` | Partial (rollback drill open) |
| Runbooks and incident response | N2, G2 | `docs/security/` runbooks | Partial (stuck-approval runbook open) |
| QA / demonstration data | E5, M2 | `scripts/demo/generate-qa-data.ts`, `tests/qa-demo-data.test.ts` | Generator tested; business-evidence pack not produced |

The crosswalk is deliberately one-directional: a technical area can never be
counted as a *new* capability, and it cannot lift a canonical score unless the
canonical criterion itself passes.

---

## Verification snapshot

Exact results are recorded in `docs/reports/maacash-enterprise-controls-phase1-report.md`
§G. Summary at the time of this reassessment:

- `npm run typecheck` — clean.
- `npm run lint` — 0 errors, 219 pre-existing warnings.
- `npm test` — **200 files, 2282 tests passed** (482.95 s).
- `npm run test:pg` — 18 files / 89 tests passed; 83 migrations, no pending.
- `npm run build` — production build complete.
- `npm run test:e2e` — 142 passed, 0 failed, 0 skipped (12.0 m).
- `npm run db:migrate:status` — 83 migrations applied; schema diff "No
  difference detected".
- `tests/qa-demo-data.test.ts` — 6/6 passing.

A skipped, mocked or flaky test is never recorded here as passing; where a
result is a re-run after a documented flake, the report says so.

---

## Known defects carried by this scorecard

| ID | Defect | Blocks |
| --- | --- | --- |
| FD-1 | Four of nine financial operations cannot be applied by a second administrator | C3, D3, L2.4 |
| FD-2 | No owner-published GH₵ thresholds and no decision record | D1, D3, D5 |
| FD-3 | `src/lib/withdrawal-policy.ts` is a second approval surface (`MAX_APPROVALS = 3`) | C3, D3 |
| FD-5 | Branch attribution missing on branch transfers, commission reversals and balance declarations | B3, G3 |
| FD-6 | Table owner/superuser can disable audit triggers; documented, not eliminated | G5 |
| FD-7 | Phase-4 withdrawal requests bridge to core approvals through database-verified domain approval | C1, K |
| FD-8 | Nullable `tenantId` lets a NULL-tenant row escape composite uniqueness | A4 |

Each defect is an owner decision or a named Phase 2 item; none is hidden in a
test fixture.
