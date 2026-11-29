# MaaCash enterprise controls — Phase 1 report

Date: Phase 1 close. Author: engineering.
Branch: `feat/maacash-enterprise-controls-phase0-phase1`.
Base: `origin/main` @ `fcb4b0b9e4125a488beab712eabf910a42e57f50`.

---

## A. Executive summary

Phase 1 closed the three controls that made MaaCash untrustworthy for anyone
handling real money: one administrator could pay out a withdrawal, one
administrator could rewrite a day's cash account, and application code could
rewrite or delete the audit trail.

All three are now refused by design and proved by tests on real PostgreSQL.
Alongside them, the programme gained what it previously lacked: one
configurable threshold engine in integer pesewa, a complete inventory of the
nine operations that move money, tenant-scoped reference identities, and a
permanent scorecard that re-scores all seventeen capabilities every phase.

**Phase 1: COMPLETE.** One capability (D, audit trail integrity) reaches 5/5
with 100% verified acceptance. The other sixteen are not at 5/5 and are not
described as such anywhere. Nothing was merged, deployed or run against a
production database or the real Madave account.

## B. What was asked for, and what was not done

| Requirement | Status |
| --- | --- |
| Maker-checker on withdrawals (C1) | Done |
| Maker-checker on daily-account corrections (C2) | Done |
| One configurable financial threshold engine (C3) | Engine done; owner thresholds outstanding (no GH₵ value invented) |
| Inventory of money-affecting operations, risk/approval matrix, expiry handling (C4) | Done |
| Fix audit branch attribution (C5) | Done on the money paths audited this phase; remainder recorded (FD-5) |
| Tenant-scoped unique constraints and stable idempotency identities (C6) | Done |
| Atomic float/balance reservation (C7) | Done for withdrawals and corrections; branch-transfer lifecycle recorded as Phase 2 |
| Append-only audit at the database level (C8) | Done |
| Functional, concurrency and Playwright tests (D) | Done — see §E |
| Phase 1 reassessment of all seventeen capabilities (E) | Done — scorecard §A–O2 |
| Phases 2–5 | Planned only, deliberately **not** implemented |
| QA/demonstration business | Specification and safety rules committed; generator not yet committed (§I) |

## C. Branch and integration record

- Original feature branch
  `feat/maacash3-location-subscription-privacy-agreements` (commits `4549202`,
  `3b787cf`, base `482808a`) is **preserved unmodified**.
- Its two commits were replayed onto the current `main` as `72cfa26` and
  `c587115` on the programme branch.
- No conflict was resolved by blindly choosing one side; where the two sides
  disagreed, both behaviours were re-expressed against the current schema and
  re-proved by the commits' own tests.
- History on `main` was never rewritten; no force-push was used at any point.

## D. Phase 1 deliverables

| Id | Deliverable | Primary implementation |
| --- | --- | --- |
| C1 | Withdrawal maker-checker | `src/lib/actions/susu-withdrawal.actions.ts` — control decision, `operationFingerprint`, `decideDualControl`, approval consumed inside the posting transaction |
| C2 | Daily-account correction maker-checker | `src/lib/actions/daily-account.actions.ts` — `payloadSnapshot`, revision guard, `correctDailyAccountWithApproval` |
| C3 | Threshold engine | `src/lib/finance/control-policy.ts` — `FINANCIAL_OPERATIONS`, `evaluateControlPolicy`, `resolveControlDecision`, `createControlPolicyVersion`, `listControlPolicies` |
| C4 | Inventory and matrix | `src/lib/finance/money-operations.ts`, `docs/security/FINANCIAL-CONTROL-MATRIX.md` |
| C5 | Branch attribution | withdrawal, daily account, contribution, remittance and reversal audit rows now carry the responsible branch |
| C6 | Tenant-scoped identity | `@@unique([tenantId, referenceId])`, `@@unique([tenantId, idempotencyKey])`, `requestKey` reuse; migration `20270115_enterprise_financial_controls` |
| C7 | Atomic reservation | account lock plus approval claim in one transaction; a retried request posts once (`tests/pg-withdrawal-concurrency.test.ts`) |
| C8 | Append-only audit | DB triggers on `AuditLog` and `PlatformAuditLog`; `src/lib/audit-retention.ts` is the only escape |

## E. Verification evidence

All commands were run on the programme branch, against isolated databases and
synthetic data only.

| Command | Result |
| --- | --- |
| `npm run typecheck` | **exit 0** — no errors |
| `npm run lint` | **exit 0** — 0 errors, 219 pre-existing warnings |
| `npm test` | **exit 0** — 199 test files, **2271 tests passed**, 324 s |
| `npm run build` | **exit 0** — production build completed |
| `npm run test:pg` | **exit 0** — 18 test files, **83 tests passed**; `prisma migrate deploy` reported 82 migrations, no pending, no drift |
| `npm run test:e2e` | **exit 0** — **142 Playwright tests passed** (10.2 min) |

New suites that carry Phase 1 acceptance:

| Suite | Tests | Proves |
| --- | --- | --- |
| `tests/financial-maker-checker.test.ts` | 11 | hold-and-approve, retry dedupe, self-approval denial, apply-once, changed-payload refusal, expired refusal, daily-cap block, sole-admin exception, second-admin-unavailable block, rejection |
| `tests/daily-account-correction-approval.test.ts` | 7 | snapshotted figures, self-approval denial, apply-once, revision change refusal, expiry, magnitude floor |
| `tests/finance-control-policy.test.ts` | 25 | strictest-wins, fail-closed caps, pesewa conversion, fingerprint stability, version round-trip |
| `tests/money-operation-registry.test.ts` | 7 | every operation registered, owner file exists, dispatcher coverage matches the `approvalExecutable` claim |
| `tests/audit-retention-window.test.ts` | 4 | no application code deletes audit rows without opening the window |
| `tests/pg-audit-append-only.test.ts` | 7 | update, delete, truncate and Prisma write paths refused; triggers enabled; retention window is the only escape |
| `tests/pg-tenant-scoped-identity.test.ts` | 5 | same reference allowed across tenants, refused within one |

## F. Scorecard reassessment (all seventeen)

| Slot | Capability | Initial | Current | % | Status |
| --- | --- | --- | --- | --- | --- |
| A | Tenant isolation and branch scoping | 4 | 4 | 80% | AMBER |
| B | Authentication, step-up and session integrity | 3 | 3 | 60% | AMBER |
| C | Financial dual control and maker-checker | 3 | **4** | 80% | AMBER |
| D | Audit trail integrity | 1 | **5** | 100% | **GREEN** |
| E | Offline capture and sync integrity | 2 | 2 | 40% | RED |
| F | Data lifecycle, retention and deletion | 1 | **2** | 40% | RED |
| G | Money math and ledger invariants | 3 | 3 | 60% | AMBER |
| H | Approvals queue and operator workflow | 3 | 3 | 60% | AMBER |
| I | Reconciliation and daily close | 3 | 3 | 60% | AMBER |
| J | Customer lifecycle, KYC and requests | 4 | 4 | 80% | AMBER |
| K | Notifications, messaging and consent | 4 | 4 | 80% | AMBER |
| L1 | Location capture and branch attribution | 4 | 4 | 80% | AMBER |
| L2 | Privacy notices and agreements | 3 | 3 | 60% | AMBER |
| M | Financial control policy and governance | 2 | **3** | 60% | AMBER |
| N | Reporting, exports and evidence packs | 2 | 2 | 40% | RED |
| O1 | Operations runbooks and incident response | 3 | 3 | 60% | AMBER |
| O2 | Deployment, migrations and environment safety | 3 | 3 | 60% | AMBER |

**Programme total: 1 GREEN, 13 AMBER, 3 RED.** No capability other than D is
claimed complete, and D is claimed only because every one of its five criteria
has a passing test.

## G. Security analysis

**What the controls now defend against**

- One administrator posting a withdrawal, a correction or a reversal alone.
- An administrator approving their own request.
- An approved operation being changed between approval and posting.
- An approval being replayed after it was consumed or after it expired.
- Application code, a compromised application role or an operator command
  rewriting or deleting audit history.
- Two businesses colliding on a receipt number, or one business silently
  blocking another through a shared identity.

**What they do not defend against (stated, not hidden)**

- A database superuser, who can drop the append-only trigger.
- Two administrators colluding.
- A tenant with exactly one administrator: the break-glass exception is
  recorded, not blocked.
- An empty policy table: it means today's thresholds, and that is a decision.

## H. Deliberate decisions and trade-offs

1. **One approver.** The programme did not invent a second signature; one
   independent administrator who proves presence is the control.
2. **No invented thresholds.** Publishing GH₵ limits is an owner decision
   (FD-2). The engine is complete, the values are not.
3. **Replay is refused, not celebrated.** A same-intent retry returns
   `success: false` with 'already processed', so the administrator sees the
   truth instead of a second confirmation.
4. **Fail closed on unverifiable caps.** A daily cap that cannot be computed
   blocks the operation.
5. **Tests set the tenant.** Rather than weakening a tenant-scoped index to keep
   a legacy test green, the tests now carry the tenant.

## I. Known defects and outstanding work

| Id | Defect | Status |
| --- | --- | --- |
| FD-1 | Four money operations cannot yet be applied by a second administrator (commission reversal, branch transfer request/approval, balance declaration) | Phase 2 |
| FD-2 | No GH₵ threshold published | Owner decision |
| FD-3 | `src/lib/withdrawal-policy.ts` remains a second approval surface | Phase 2 |
| FD-4 | Withdrawal form kept its idempotency key when the intent changed | **Fixed** |
| FD-5 | Branch attribution missing on branch-transfer, commission and balance-declaration audit rows | Phase 2 |
| FD-6 | Append-only guard does not stop a database superuser | Accepted, documented |

**QA/demonstration business:** the specification, safety rules, dataset volumes
and three-level evidence matrix are committed at
`docs/testing/QA-DEMONSTRATION-DATA.md`. The generator itself is **not yet
committed**, because it needs an owner-provisioned database and owner-chosen
administrator credentials, and it must not print a password. This is reported
as outstanding rather than claimed as done.

## J. Owner actions required

1. Approve the branch and the pull request (the PR is opened, not merged).
2. Publish the GH₵ thresholds and daily caps — or state that none apply. This
   is FD-2 and it is the single largest remaining control gap.
3. Decide whether `withdrawal-policy.ts` is retired into the control engine.
4. Provision the QA/demo database and credentials so the generator can be
   committed and run.
5. Review FD-1: four operations are dual-control in policy but not yet
   applicable by a second administrator.

## K. What was not done

- **No merge.** The pull request is opened against `main` and left open.
- **No force-push.** The branch is additive.
- **No production migration or deploy.** The new migration was applied only to
  the disposable PostgreSQL target.
- **No real financial transaction.** All money is synthetic.
- **No touch of the real Madave account** or of unrelated containers.
- **Phases 2–5 were not implemented.** They are planned in the phase register.

## L. Pull request and deployment status

| Item | State |
| --- | --- |
| Branch pushed | `feat/maacash-enterprise-controls-phase0-phase1` |
| Pull request | [#77](https://github.com/Delkay-byte/BloomCore-One/pull/77) against `main`, **not merged** |
| Migration | Committed; applied to disposable PostgreSQL; verified no drift |
| Production | Untouched |

## M. Verdict

**Phase 1: COMPLETE.**

The controls that decide whether MaaCash can be trusted with money are now
real, connected and proved: dual control on withdrawals and corrections,
one threshold engine, tenant-scoped identity, and an audit trail the
application cannot rewrite.

The programme is **1 of 17 capabilities GREEN**. The other sixteen are
honestly scored, their gaps are named, and none is described as finished.

