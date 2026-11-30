# Money-operation inventory and financial control matrix

Owner: engineering. Status: Phase 1 of the enterprise control programme
(branch `feat/maacash-enterprise-controls-phase0-phase1`).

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
| `finance.daily_account.correct` | Daily account correction | Susu | `daily-account.actions.ts` | `finance.daily_account.correct` | yes | The day's cash and float figures are rewritten after the close |
| `susu.commission.reverse` | Commission reversal | Susu | `financial-reversal.actions.ts` | none yet | **no** | Earned commission can be reversed without a second signature |
| `branch.transfer.create` | Branch transfer request | Susu | `branch-transfer.actions.ts` | none yet | **no** | Float leaves a branch with no owner or receiving-branch sight of it first |
| `branch.transfer.approve` | Branch transfer approval | Susu | `branch-transfer.actions.ts` | `finance.branch_transfer.approve` | **no** | A transfer is completed by the person who requested it |
| `branch.balance.declare` | Branch balance declaration | Susu | `branch-liquidity.actions.ts` | none yet | **no** | A branch declares a float position nobody else verified |

**The four `no` rows are the honest Phase 1 gap.** A control policy can put
them under dual control, and the request is created, but the approvals screen
cannot yet apply them: the owning action has its own lifecycle and its own
authorisation. They are recorded as outstanding in the scorecard (C3, D3) and
are Phase 2 work. They are not described anywhere as complete.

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
- Tenant-scoped unique identities leave rows with `tenantId IS NULL`
  unprotected. The application never writes such rows for money operations;
  the tests set the tenant rather than weakening the index.
- Thresholds are only as good as the policy rows an owner has published. An
  empty policy table means no amount ceiling; it does **not** remove the
  mandatory second person for withdrawals and corrections, and it does not
  authorise a one-administrator exception.
- The audit trail is role-guarded, not superuser-proof. The exact boundary,
  the purge routine and the required grants are in
  `docs/security/DATABASE-ROLE-MODEL.md`.

## 7. Related documents

- `docs/security/FINANCIAL-OPERATION-SECURITY.md` — the control surfaces and
  threat model before Phase 1.
- `docs/security/ADR-FINANCIAL-CORRECTIONS.md` — correction and reversal
  decisions.
- `docs/security/DATABASE-ROLE-MODEL.md` — database roles, audit triggers,
  retention routine and the superuser boundary.
- `docs/audits/maacash-enterprise-5-of-5-scorecard.md` — current scores and
  evidence for the canonical capabilities.
