# Money-operation inventory and financial control matrix

Owner: engineering. Status: Phase 2 of the enterprise control programme
(branch `feat/maacash-enterprise-controls-phase2`, stacked on the Phase 1
branch). Phase 2 adds `finance.reconciliation.adjust`; the registry therefore
contains ten operations, the nine original money operations plus reconciliation.

This document is the permanent answer to one question: **which actions can
move or rewrite money in MaaCash, and what stops one person from doing them
alone?** The machine-readable twin of this table is
`src/lib/finance/money-operations.ts`; `tests/money-operation-registry.test.ts`
fails the build if the two disagree.

## 1. What the control has to prevent

| Failure | Consequence |
| --- | --- |
| One administrator pays out a customer balance and keeps the cash | Loss, and no independent record of who authorised it |
| One administrator reverses a contribution or remittance | The day's takings can be made to balance on paper |
| One administrator rewrites the day's cash account after close | Shortfalls disappear into a correction |
| A stale approval is replayed days later | Yesterday's decision authorises today's money |
| The same approval is applied twice | Double payout |
| The approved figures are edited between request and approval | Approval for GH₵100 releases GH₵1 000 |
| An administrator approves their own request | The control becomes a signature on your own cheque |

## 2. The operations

`step-up` is the short-lived re-authentication grant the poster must hold
(`src/lib/security/step-up.ts`). `apply` says whether a second administrator
can apply the operation from the approvals screen today. `risk` is the
consequence of posting it with no second control.

| Operation | Label | Module required | Owner | Step-up | Apply | Risk if uncontrolled |
| --- | --- | --- | --- | --- | --- | --- |
| `susu.withdrawal` | Susu withdrawal | Susu + MoMo | `susu-withdrawal.actions.ts` | `susu.withdrawal` | yes | One administrator pays out a balance, or inflates the commission taken from it |
| `susu.withdrawal.reverse` | Susu withdrawal reversal | Susu | `financial-reversal.actions.ts` | `susu.withdrawal.reverse` | yes | A payout is erased from the ledger without a second signature |
| `susu.contribution.reverse` | Susu contribution reversal | Susu | `financial-reversal.actions.ts` | `susu.contribution.reverse` | yes | A customer deposit is removed and the day looks short |
| `susu.remittance.reverse` | Collector remittance reversal | Susu | `susu-collector.actions.ts` | `susu.remittance.reverse` | yes | A collector handover is undone, hiding cash collected from customers |
| `susu.commission.reverse` | Commission reversal | Susu | `commission-reversal.actions.ts` | `susu.commission.reverse` | yes | Earned commission is reversed without a second signature |
| `finance.daily_account.correct` | Daily account correction | Susu | `daily-account.actions.ts` | `finance.daily_account.correct` | yes | The day's cash and float figures are rewritten after the close |
| `branch.transfer.create` | Branch transfer request | Susu | `branch-transfer.actions.ts` | `finance.branch_transfer.create` | yes | Float is reserved or moved with no owner or receiving-branch sight of it first |
| `branch.transfer.approve` | Branch transfer approval | Susu | `branch-transfer.actions.ts` | `finance.branch_transfer.approve` | yes | A transfer is approved by the person who requested it |
| `branch.balance.declare` | Branch balance declaration | Susu | `branch-transfer.actions.ts` | `finance.branch_balance.declare` | yes | A branch declares a float position nobody else verified |
| `finance.reconciliation.adjust` | Reconciliation adjustment | Susu | `susu-reconciliation.actions.ts` | `finance.reconciliation.adjust` | yes | A discrepancy is written off or adjusted without independent review |

All ten registry rows are executable from the approvals queue in Phase 2. The
queue resolves the owning action, not a generic update: a balance declaration
is applied by `declareBranchBalance`, a transfer request by
`requestBranchTransfer`, a commission reversal by `reverseCommission`, and a
reconciliation adjustment by `applyReconciliationAdjustment`. None of those
actions accepts a browser-supplied branch or amount as trusted authority.

### The mandatory floor (added by the Phase 1 re-audit)

Two operations can never be configured below one independent administrator:

| Operation | Why it is mandatory |
| --- | --- |
| `susu.withdrawal` | It pays a customer's balance out of the business |
| `finance.daily_account.correct` | It rewrites the day's cash and float after close |

`MANDATORY_APPROVAL_OPERATIONS` in `src/lib/finance/control-policy.ts` floors
`requiredApprovals` at 1, forces step-up, and contributes the
`baseline:mandatory-approval` rule to every decision. An empty policy table —
or a draft that tries `requiredApprovals: 0` — cannot remove the requirement.
The only route for a business with one administrator is the explicit,
owner-authored exception described below. This is deliberately a floor on the
*decision*, not a UI default.

## 3. How a decision is made

1. **Policy lookup** (`resolveControlDecision` in
   `src/lib/finance/control-policy.ts`). Versioned, effective-dated
   `FinancialControlPolicy` rows are matched by scope: tenant, branch, or one
   actor. The strictest applicable rule wins, on each dimension independently,
   so a branch rule can raise the bar but cannot lower a tenant rule.
2. **Amounts are integer pesewa.** Nothing compares floats. A value that
   cannot be converted exactly is rejected rather than rounded
   (`toPesewaStrict` returns `null`).
3. **Fails closed.** If the daily cap cannot be verified, the operation is
   blocked, not allowed. If a second administrator does not exist for the
   tenant, the operation is blocked with an explicit reason rather than
   silently downgraded.
4. **Nothing is invented.** With no policy rows there is no GH₵ ceiling: the
   system applies only the mandatory floor (above). No amount is assumed
   anywhere. Production thresholds remain an owner decision (FD-2).
5. **No silent single-administrator posting.** If a second administrator is
   required and none exists, the decision blocks with
   `second_administrator_unavailable` unless the owner has authored the
   exception policy; the exception needs a written reason, step-up, an audit
   row and an owner notification.

### Block reasons

| Reason | Meaning |
| --- | --- |
| `amount_above_policy_ceiling` | Above the ceiling in force; needs a second administrator |
| `daily_limit_exceeded` | Today's total for this operation would exceed the daily cap |
| `daily_limit_unverifiable` | The cap cannot be computed; the operation is refused rather than guessed |
| `second_administrator_unavailable` | Dual control is required but no other active administrator exists |
| `negative_amount` | A negative or non-numeric amount was supplied |

## 4. Approval lifecycle

```
request -> pending --(independent approver, step-up)--> approved --(apply)--> consumed
              |                                              |
              +--> rejected                                  +--> (apply fails) -> pending again
              +--> expired (TTL 24h, swept)                       (expired) -> refused
```

- **One independent approver.** `MAX_REQUIRED_APPROVALS = 1`. The approver
  must be a different user from the requester; self-approval is refused at
  the decision step, not merely hidden in the UI.
- **Step-up is always required to approve.** A second administrator proves
  presence at the moment of approval, not only at request time.
- **TTL is 24 hours** (`FINANCIAL_APPROVAL_TTL_MS`). Expiry is recorded on the
  row and emitted as a system-attributed security event; an expired approval
  cannot be approved or applied, and the requester must raise a new request.
- **Binding.** The approval carries the branch that owns the movement, a
  SHA-256 `payloadHash` over the canonical operation payload (and, for
  daily-account corrections, a `payloadSnapshot` of the exact figures), and
  the ids of the policy versions that produced the decision. Applying a
  materially different operation fails the hash check.
- **Single use.** Applying claims the row atomically (status "approved" is
  flipped to "consumed" in the same transaction as the posting). A second
  apply finds nothing to consume and is refused.
- **Stable identity.** A caller that has a request identity (the withdrawal
  idempotency key) reuses it on every retry. The approval is keyed by
  `(tenantId, requestKey)`, so an administrator pressing the same button
  twice cannot create two approvals — and a genuinely different operation
  under the same identity is refused, not silently accepted.
- **Break-glass, governed.** A one-administrator business can post only when
  the owner has authored a policy version with
  `allowSingleAdministratorException: true`, and the poster supplies a written
  reason (≥10 characters) and step-up. The posting records `exceptionUsed`,
  `exceptionReason`, no `approvedBy`, a security event and an owner
  notification. It is not a bypass: the request names the policy version that
  authorised it, and the owner can see every use.
- **The approver cannot pay.** `payWithdrawalRequest` refuses the approver
  unconditionally, before the claim. Approving a withdrawal and then paying it
  is one person wearing two hats, regardless of how the policy was configured.

## 5. Expiry handling

Expiry is enforced in three places, so no single failure opens a window:

1. The decision query requires `expiresAt > now` in its conditional update.
2. The apply path re-reads and re-checks the row inside the posting
   transaction.
3. `expireStaleFinancialApprovals` sweeps stale rows and writes the
   system-attributed audit event. The approvals screen shows pending, expired
   and failed rows rather than only the happy path.

## 6. Threat model (what this does not do)

- This is **segregation of duties inside one business**, not a defence
  against a database superuser or against two administrators colluding.
- The audit trail is append-only at the database level, but a superuser can
  drop the trigger. That limit is stated rather than hidden.
- Tenant-scoped identities are enforced in PostgreSQL for money-bearing
  references even when historical rows have `tenantId IS NULL`, using an
  expression unique index over `COALESCE("tenantId", '__null_tenant__')`.
  Null-tenant rows are therefore still one identity per reference; a
  genuinely unowned row cannot silently collide with a tenanted row or create
  a second copy. Rows that cannot be mapped to a tenant must be quarantined
  and documented, never guessed into a business. A future `tenantId NOT NULL`
  migration still needs a verified production data audit.
- Thresholds are only as good as the policy rows an owner has published. An
  empty policy table means no amount ceiling; it does **not** remove the
  mandatory second person for withdrawals and corrections, and it does not
  authorise a one-administrator exception.
- The audit trail is role-guarded, not superuser-proof. The exact boundary,
  the purge routine and the required grants are in
  `docs/security/DATABASE-ROLE-MODEL.md`.

## 8. Branch audit attribution inventory (Phase 2)

Every operation above writes an audit row inside the same transaction as the
money mutation or the controlled application. The table maps each operation to
the action that owns the decision, the trusted source of the responsible
branch, the audit action, and the database test that exercises the path.
Browser `branchId` values are never trusted: the action resolves the branch from
the tenant-owned account, transfer, contribution, remittance, commission or
reconciliation session after a tenant-scoped read.

| Operation | Owning action | Trusted branch source | Audit action | Branch recorded | Verification |
| --- | --- | --- | --- | --- | --- |
| `susu.withdrawal` | `processWithdrawal` | account branch resolved server-side | `susu.withdrawal_processed` | yes | `tests/pg-withdrawal-concurrency.test.ts` |
| `susu.withdrawal.reverse` | `reverseWithdrawal` | original withdrawal branch, then account | `susu.withdrawal_reversed` | yes | `tests/financial-security.test.ts` |
| `susu.contribution.reverse` | `reverseContribution` | original contribution branch | `susu.contribution_reversed` | yes | `tests/financial-security.test.ts` |
| `susu.remittance.reverse` | `reverseRemittance` | original remittance branch | `susu.remittance_reversed` | yes | `tests/pg-financial-corrections.test.ts` |
| `susu.commission.reverse` | `reverseCommission` | original commission branch, then account | `susu.commission_reversed` | yes | `tests/commission-reversal.test.ts` |
| `finance.daily_account.correct` | `correctDailyAccountWithApproval` | daily account location | `daily_account.corrected` | yes | `tests/pg-financial-corrections.test.ts` |
| `branch.transfer.create` | `requestBranchTransfer` | stored transfer source location | `branch_transfer.requested` | yes | `tests/pg-branch-transfer-reservation.test.ts` |
| `branch.transfer.approve` | `approveBranchTransfer` | stored transfer source location | `branch_transfer.approved` | yes | `tests/pg-branch-transfer-reservation.test.ts` |
| `branch.balance.declare` | `declareBranchBalance` | validated location in the tenant | `branch_balance.declared` | yes | `tests/branch-transfers.test.ts` (SQLite); PostgreSQL schema in `tests/pg-branch.test.ts` |
| `finance.reconciliation.adjust` | `applyReconciliationAdjustment` | reconciliation session branch | `susu.reconciliation_adjustment_applied` | yes | `tests/pg-reconciliation-adjustment.test.ts` |

The audit row also carries the actor, tenant, operation/target, outcome and
timestamp. The operation-specific details carry the amount in integer pesewa,
the reason, requester and approver where an approval was used, the policy
version ids, the payload fingerprint, and the financial reference. The
`finance.approval_applied` row repeats the approval identity, amount, branch,
payload hash, policy versions, requester and approver so the decision and the
posting can be reconciled independently.

## 7. Related documents

- `docs/security/FINANCIAL-OPERATION-SECURITY.md` — the control surfaces and
  threat model before Phase 1.
- `docs/security/ADR-FINANCIAL-CORRECTIONS.md` — correction and reversal
  decisions.
- `docs/security/DATABASE-ROLE-MODEL.md` — database roles, audit triggers,
  retention routine and the superuser boundary.
- `docs/audits/maacash-enterprise-5-of-5-scorecard.md` — current scores and
  evidence for the canonical capabilities.