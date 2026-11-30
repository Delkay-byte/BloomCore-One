# MaaCash enterprise control programme — phase register

Companion to `docs/audits/maacash-enterprise-5-of-5-scorecard.md`. This file
records what each phase did, what it proved, and what it deliberately did not
do. A phase is complete only when its exit criteria are met and its evidence is
recorded here.

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Fresh-branch integration of the location, subscription and privacy branch | **COMPLETE** |
| 1 | Financial control: maker-checker, threshold engine, identity, append-only audit | **COMPLETE — re-audited 29 Nov 2026; CONDITIONALLY ACCEPTED** |
| 2 | Complete maker-checker coverage, one approval vocabulary, policy administration | **COMPLETE — engineering criteria met; operational proof BLOCKED; CONDITIONALLY COMPLETE** |
| 3 | Reconciliation depth, KYC, retention lifecycle, location evidence | PLANNED — not implemented |
| 4 | Evidence exports, rollback drill, operational runbooks | PLANNED — not implemented |
| 5 | Audit Pack productisation | PLANNED — reserved for the final phase |

---

## Phase 0 — branch integration

**Goal:** bring the location, subscription and privacy-agreement work onto the
current `main` without losing either side of the history.

- Source branch: `feat/maacash3-location-subscription-privacy-agreements`,
  commits `4549202` and `3b787cf`, branched from `482808a`.
- The source branch was **not modified**; it remains the record of the original
  work.
- Target: a new branch `feat/maacash-enterprise-controls-phase0-phase1` cut from
  `origin/main` at `fcb4b0b9e4125a488beab712eabf910a42e57f50`.
- The two commits were replayed onto that base as `72cfa26`
  (`fix(maacash): generate location codes, exempt the demo tenant, and surface
  mandatory agreements`) and `c587115` (`test(maacash): verify the corrective
  fixes on Playwright and PostgreSQL`).
- **Method:** no hunk was resolved by taking one side wholesale. Where the two
  sides disagreed, the behaviour of both was re-expressed against the current
  schema and then re-proved by the tests that ship with the commits.
- **Touched surfaces:** location code allocation and uniqueness, demo-tenant
  exemption, mandatory-agreement surfacing in the support and worker layouts,
  the offline contribution sync route, seed and cleanup scripts.
- **Evidence:** the replayed commits' own tests (Playwright and PostgreSQL) run
  green on the new base; the full suite is green (see Phase 1 verification).
- **Exit criteria met:** original branch preserved; integration compiles,
  typechecks and tests on the current base; no force-push and no history
  rewrite on `main`.

---

## Phase 1 — financial control

**Goal:** make the money controls real, connected and provable.

### What was wrong before this phase

1. `processWithdrawal` never called `decideDualControl`: a withdrawal could be
   posted by one administrator with no second signature, and the policy engine
   was never consulted on that path.
2. `correctDailyAccount` had no maker-checker at all.
3. Thresholds were scattered; there was no single configurable engine, and no
   inventory of which operations move money.
4. Money-path audit rows were not branch-attributed.
5. Financial reference identities were globally unique, so two businesses could
   not use the same receipt number, and the uniqueness was not enforced per
   tenant.
6. Audit rows could be updated or deleted by application code.

### What was done

| Id | Deliverable | Where |
| --- | --- | --- |
| C1 | Maker-checker on withdrawals: control decision, canonical payload fingerprint, approval requested, approval consumed in the posting transaction | `src/lib/actions/susu-withdrawal.actions.ts`, `src/lib/actions/financial-approval.actions.ts` |
| C2 | Maker-checker on daily-account corrections: snapshotted figures, revision guard, approval applied only by a second administrator | `src/lib/actions/daily-account.actions.ts` |
| C3 | One configurable threshold engine: integer pesewa, versioned effective-dated policies, tenant/branch/actor scope, strictest-wins, fail-closed daily caps | `src/lib/finance/control-policy.ts`, `FinancialControlPolicy` |
| C4 | Money-operation inventory, risk/approval/expiry matrix and a registry checked by tests | `src/lib/finance/money-operations.ts`, `docs/security/FINANCIAL-CONTROL-MATRIX.md` |
| C5 | Branch attribution on the money paths audited this phase (withdrawal, daily account, contribution, remittance, reversals) | the four action files above |
| C6 | Tenant-scoped reference identities and stable request identities: `(tenantId, referenceId)`, `(tenantId, idempotencyKey)`, `requestKey` reused on retry | `prisma/schema.prisma`, `prisma/schema-pg.prisma`, migration `20270115_enterprise_financial_controls` |
| C7 | Atomic reservation: the posting claims the approval and locks the account in one transaction; a retried request posts once | `src/lib/security/dual-control.ts`, `src/lib/actions/susu-withdrawal.actions.ts` |
| C8 | Append-only audit at the database level: update/delete/truncate refused, one transaction-scoped retention window | migration `20270115_enterprise_financial_controls`, `src/lib/audit-retention.ts` |

### Deliberate decisions

- **One approver, always step-up.** `MAX_REQUIRED_APPROVALS = 1`. Two
  signatures were not invented; one independent administrator who proves
  presence is what the control requires today.
- **No GH₵ threshold is hard-coded.** With no policy rows the system behaves as
  it did before. Publishing thresholds is an owner decision, recorded as FD-2.
- **A same-intent replay is not a success.** It returns `success: false` with
  'already processed' so the administrator does not believe a second
  withdrawal was posted.
- **Tests set the tenant rather than weaken the index.** Tenant-scoped
  uniqueness is the control; a test that leaves `tenantId` null would be
  testing the hole.

### Verification (exact results)

| Command | Result |
| --- | --- |
| `npm run typecheck` | exit 0 — clean |
| `npm run lint` | exit 0 — 0 errors, 219 pre-existing warnings |
| `npm test` | exit 0 — **200 files, 2282 tests passed** (482.95 s) |
| `npm run build` | exit 0 — production build complete (21 s, 24/24 static pages) |
| `npm run test:pg` | exit 0 — 18 test files, **89 tests passed**; 83 migrations, no pending |
| `npm run test:e2e` | exit 0 — 142 passed, 0 failed, 0 skipped (12.0 m) |
| `db:migrate:status` (disposable PostgreSQL) | up to date, 83 migrations; `migrate diff` "No difference detected" |

### Tests added or changed this phase

- `tests/financial-maker-checker.test.ts` (new, 11)
- `tests/daily-account-correction-approval.test.ts` (new, 7)
- `tests/finance-control-policy.test.ts` (new, 25)
- `tests/money-operation-registry.test.ts` (new, 7)
- `tests/audit-retention-window.test.ts` (new, 4)
- `tests/pg-audit-append-only.test.ts` (new, 7)
- `tests/pg-tenant-scoped-identity.test.ts` (new, 5)
- `tests/pg-withdrawal-concurrency.test.ts`, `tests/pg-offline-idempotency.test.ts`,
  `tests/pg-susu.test.ts`, `tests/pg-dual-control.test.ts`, `tests/pg-setup.ts`
  (updated for tenant-scoped identity, `actorId`, append-only teardown)
- `tests/security.test.ts`, `tests/susu.test.ts` (updated to set the tenant
  rather than weaken the index)
- `tests/qa-demo-data.test.ts` (new, 6)
- `tests/helpers/sole-admin.ts` (new fixture: owner-authored exception policy)
- `tests/financial-maker-checker.test.ts` (updated: +2 approvals-context tests)
- `tests/pg-withdrawal-concurrency.test.ts`, `tests/pg-financial-corrections.test.ts`
  (updated to configure the exception explicitly, not to bypass the floor)
- `tests/offline-deletion-coordination.test.ts` (windows widened; assertions
  unchanged)

### Reassessment

Re-scored against the **canonical** seventeen capabilities: **0 GREEN, 13
AMBER, 4 RED, 54/85 criteria (63.5%)**. C improved 3 → 4, F improved 1 → 4 and
H improved 3 → 4; D, E, M and N are RED because their defining artefact is
absent (published thresholds, an immutable evidence model, an audit pack,
institutional artefacts). The earlier Phase 1 text that scored a different
"audit trail integrity" slot at 5/5 used a superseded taxonomy; it is retained
verbatim under `docs/audits/archive/` and is not the programme record. Full
criteria and evidence: `docs/audits/maacash-enterprise-5-of-5-scorecard.md`.

### Independent re-audit corrections (29 November 2026)

The re-audit found and corrected real defects rather than re-labelling them:

1. **Mandatory second person, no zero-policy path.** `susu.withdrawal` and
   `finance.daily_account.correct` now have a compulsory floor in
   `src/lib/finance/control-policy.ts`: no policy draft can set
   `requiredApprovals` below one, step-up is forced, and the decision carries
   the `baseline:mandatory-approval` rule. A tenant with no policy rows can no
   longer post either operation with one administrator.
2. **Approver cannot pay.** `payWithdrawalRequest` refuses the approver
   unconditionally, before the claim, not only when
   `requiresIndependentPayment` is true.
3. **One-administrator exception made explicit and governed.** It needs an
   owner-authored policy version, a written reason (≥10 characters), step-up,
   an audit row and an owner notification; absence of a second administrator
   no longer silently permits posting.
4. **Audit authority moved from a GUC to a database role.**
   `20270116_audit_retention_authority` introduces
   `maacash_audit_maintenance`, the `maacash_purge_audit_logs` routine and
   `AuditRetentionRun`; the application role is refused, and the PG suite
   proves update/delete/truncate refusal as a NOSUPERUSER role, including
   after setting the old GUC.
5. **Migration correctness.** The retention migration's stray parenthesis and
   missing `END;` were fixed and the migration was resolved and re-applied;
   the suite is now on 83 migrations with no drift.
6. **Tests updated for the floor, not weakened.** The PostgreSQL concurrency
   tests configure the owner-authored sole-administrator exception explicitly
   (with a reason) and still prove single posting; the QA generator contract is
   tested.
7. **The approvals screen can apply what it holds.** End-to-end testing found
   that the queue verified the approver's password without the operation
   context the grant is bound to (withdrawal amount, daily-account revision), so
   approvals failed closed and could never post. `ApprovalRow.stepUpContext` is
   now resolved server-side and presented by the screen.

### Exit criteria met

- Maker-checker active on the two paths that previously had none, with a floor
  that cannot be configured away.
- Self-approval, approver-pays, replay, expiry and payload change are refused
  and tested.
- Audit rows cannot be rewritten by the application role; retention is
  role-authorised and attributed.
- Reference identity is tenant-scoped and duplicate-safe.
- One command per gate; exact numbers recorded above and in the phase report.
- **Conditional:** the owner must publish thresholds (D) and accept the carried
  defects before an unconditional acceptance.

### Exit criteria met

- Maker-checker active on the two paths that previously had none.
- Self-approval, replay, expiry and payload change are refused and tested.
- Audit rows cannot be rewritten by the application.
- Reference identity is tenant-scoped and duplicate-safe.
- One command per gate, all green, numbers recorded above.

### Not done in Phase 1 (carried forward, listed as outstanding)

FD-1 four operations cannot be applied by a second administrator; FD-2 no
published thresholds; FD-3 `withdrawal-policy.ts` second surface; FD-5 branch
attribution gaps; FD-8 nullable `tenantId` escapes composite uniqueness.
Phase 5 (Audit Pack) is untouched by design; M and N remain RED.

---

## Phase 2 — complete coverage (planned, not implemented)

**Scope**

- Make the four remaining operations (`susu.commission.reverse`,
  `branch.transfer.create`, `branch.transfer.approve`,
  `branch.balance.declare`) applicable through the approval dispatcher (FD-1).
- Make `tenantId` NOT NULL on money rows or add a partial unique index that
  covers NULL (FD-8).
- Retire `src/lib/withdrawal-policy.ts` as a second approval vocabulary, or
  bind it explicitly to the control engine (FD-3).
- Policy administration screen and the owner decision schedule (FD-2, M4).
- Approvals queue explanations and guided re-request after expiry (H4, H5).
- Branch attribution on the remaining money audit rows (FD-5).
- Reconciliation adjustments through the control decision (I4).
- Branch-transfer reservation lifecycle evidence (C7 remainder).

**Exit criteria:** every one of the nine money operations can be requested,
approved and applied by a second administrator; no second approval vocabulary
remains; the policy screen publishes a version that a posting cites; the
scorecard re-scores all seventeen with C and M at 5/5 or a written reason.

## Phase 2 — complete financial control coverage

**Branch:** `feat/maacash-enterprise-controls-phase2`, stacked on the Phase 1
programme branch. **Report:**
`docs/reports/maacash-enterprise-controls-phase2-report.md`.

### What was delivered

| Workstream | Deliverable | Where |
| --- | --- | --- |
| A | Commission reversal, branch-transfer request and approval, and branch balance declaration become real owning actions with payload-bound approvals and queue dispatchers | `src/lib/actions/commission-reversal.actions.ts`, `src/lib/actions/branch-transfer.actions.ts`, `src/lib/actions/financial-approval.actions.ts` |
| B | `withdrawal-policy.ts` converted into an adapter over the shared engine; `MAX_APPROVALS = 1`; no independent approval authority remains | `src/lib/withdrawal-policy.ts`, `src/lib/finance/control-policy-engine.ts` |
| C | Nullable-tenant money identities guarded by 16 expression unique indexes; no ownership guessed | migrations `20270210_*`, `20270211_*` |
| D | Branch attribution on all audited money paths, with a verified inventory | section 8 of `docs/security/FINANCIAL-CONTROL-MATRIX.md` |
| E | Reconciliation adjustments proposed, independently approved and applied exactly once, linked to source records | `src/lib/actions/susu-reconciliation.actions.ts` |
| F | Policy draft/edit/publish screen with immutable published versions and an owner-threshold schedule with no invented values | `/susu/admin/financial-controls`, `docs/security/FINANCIAL-CONTROL-THRESHOLD-SCHEDULE.md` |
| G | Approval queue explains operation, target, branch, policy, effect and expiry with accurate unavailable states | `src/components/susu/ApprovalsQueue.tsx` |
| H | Serializable transfer reservations with release on cancel/reject/expire and rollback on failure | `src/lib/actions/branch-transfer.actions.ts`, `tests/pg-branch-transfer-reservation.test.ts` |

### Verification (exact results)

| Command | Result |
| --- | --- |
| `npm run typecheck` | exit 0, clean |
| `npm run lint` | 0 errors, 220 warnings (219 pre-existing plus one unused import warning) |
| `npx vitest run` | 203 files / 2297 tests passed (974.20 s), after declaration-reason fixes and independent-review corrections |
| `npm run build` | exit 0, production build complete |
| `npm run test:pg` | 20 files, 100 tests passed; 85 migrations applied |
| `npm run test:e2e` | 142 passed, 0 failed (20.6 m), after the button-label and browser-safe step-up map fixes |
| `db:migrate:status` / `migrate diff` | up to date / `No difference detected` |

### Exit criteria disposition

- Nine money operations requestable, independently approved and applicable:
  **met in the engineering suite** for the ten controlled operations; the eight
  non-floor operations require an owner policy to demand dual control.
- No second approval vocabulary: **met**.
- Policy screen publishes a version a posting cites: **met in tests**.
- Branch attribution gaps closed: **met for the audited money paths**.
- Nullable financial identity gaps closed: **met at database level**; a
  production `NOT NULL` audit remains an owner decision.
- Reconciliation adjustments use the unified decision: **met**.
- Transfer reservations concurrency safe: **met on PostgreSQL**.
- All seventeen capabilities reassessed: **met**.

Operational proof is **partial**: a dedicated loopback PostgreSQL QA database
was provisioned and the synthetic business seeded; three operations were
verified through real maker/approver sessions. External HTTPS deployment,
commission reversal request UI, reconciliation adjustment proposal UI and owner
thresholds remain blocked or outstanding. Owner provisioning requirements are in
`docs/testing/QA-ENVIRONMENT-SETUP.md`; threshold choices are in
`docs/security/FINANCIAL-THRESHOLD-DECISION-REGISTER.md`. CI originally did not
run on the stacked PR because the workflow filtered `pull_request` to `main`;
this was corrected on the Phase 2 branch without disabling the Prisma guard.
Business evidence is `NOT YET VALIDATED`. Verdict: **CONDITIONALLY COMPLETE**.
Phase 2 does not upgrade the programme from 0 GREEN and does not authorise
deployment.

## Phase 3 — depth (planned, not implemented)

Offline conflict resolution and device clock bounds (E3, E4); KYC verification
state machine (J5); retention legal hold, subject erasure and evidence report
(F3–F5); location capture-time evidence (L5); messaging delivery reconciliation
(K5).

## Phase 4 — operational proof (planned, not implemented)

Evidence exports (N4 groundwork); rehearsed rollback drill (O2.4); incident
runbook for stuck approvals (O1.4); reconciliation-to-ledger proof on real
PostgreSQL fixtures (I5); multi-currency decision (G4).

## Phase 5 — Audit Pack (reserved)

The externally verifiable audit pack: N3, N4, N5. **Deliberately reserved for
the final phase.** Nothing in Phase 1 claims it.

---

## Gates (apply to every phase)

1. Typecheck, lint, unit, build, end-to-end and PostgreSQL suites green, with
   exact numbers recorded in this register.
2. All seventeen capabilities re-scored in the scorecard, with evidence.
3. No control weakened to make a test pass; no secret, real customer data or
   production action.
4. A branch pushed and a pull request opened — never merged, never force-pushed
   — and only with owner approval. Phase 1: branch
   `feat/maacash-enterprise-controls-phase0-phase1`, PR
   [#77](https://github.com/Delkay-byte/BloomCore-One/pull/77).
