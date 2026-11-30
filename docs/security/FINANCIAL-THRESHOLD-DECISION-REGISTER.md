# MaaCash 3.0 — owner financial threshold decision register

Status: **owner decisions outstanding.** No GH₵ value has been published. This
register is not a policy implementation and contains no invented amounts. The
mandatory maker-checker floor applies whether or not a threshold is configured.

## Canonical operation key (resolved discrepancy)

The canonical, authoritative registry key for the daily-account correction is
**`finance.daily_account.correct`**. It is the only key in
`src/lib/finance/control-policy.ts` (`FINANCIAL_OPERATIONS`), the money-operation
registry, the step-up purpose map, the approval dispatcher and every test.

Earlier narrative in one QA report referred to `susu.daily_account.correct`.
That string exists nowhere in the repository and is **not** a second operation
identity. It is a naming slip only; no alias, no second row and no second
approval path was created. Anyone reconciling the reports should read
`susu.daily_account.correct` as `finance.daily_account.correct`.

Decision choices for every row:

1. **Publish threshold:** owner supplies the authorised pesewa value(s), scope,
   risk category and effective date.
2. **Declare none required:** owner explicitly records that no amount threshold
   is required for that operation. This is a decision, not an omission.
3. **No decision:** the operation remains unconfigured. This is **not** implicit
   approval of unlimited amount or of one-person posting.

Single-administrator exception remains disabled unless separately authorised,
reasoned, step-up authenticated, audited and owner-notified.

## Fields available

| Field | Meaning |
| --- | --- |
| `minAmountPesewa` | Lowest amount to which the rule applies. |
| `maxAmountPesewa` | Ceiling; above it the operation is blocked. |
| `dailyCumulativeLimitPesewa` | Daily total ceiling. Supported only for `susu.withdrawal` in this release. |
| `riskCategory` | `routine`, `elevated`, `high_value`, `critical`. |
| `requiredApprovals` | `0` or `1`; the mandatory floor raises the effective answer to `1` where listed. |
| `requireStepUp` | Fresh password/MFA grant bound to the operation and payload. |
| `allowSingleAdministratorException` | Owner-governed break-glass; default false. |
| `scopeType` / `scopeId` | `tenant`, `branch` or `actor` scope. |
| `effectiveFrom` / `effectiveTo` | Version lifetime; published rows are immutable. |
| `changeReason` | Mandatory explanation for every version. |

## Decision rows

| Operation | Scope options | Financial risk controlled | Mandatory floor | Current state | Owner decision required |
| --- | --- | --- | --- | --- | --- |
| `susu.withdrawal` | tenant, branch, actor | Cash paid out; commission taken from customer balance | **Yes** — one independent approval and step-up | No threshold configured; floor enforced | Publish max/daily ceiling, or explicitly declare none required |
| `susu.withdrawal.reverse` | tenant, branch, actor | Posted payout erased and customer balance restored | No amount floor; maker-checker applies | No threshold configured | Publish max and risk category, or explicitly declare none required |
| `susu.contribution.reverse` | tenant, branch, actor | Customer deposit removed; day appears short | No amount floor; maker-checker applies | No threshold configured | Publish max and risk category, or explicitly declare none required |
| `susu.remittance.reverse` | tenant, branch, actor | Collector handover undone; cash collection hidden | No amount floor; maker-checker applies | No threshold configured | Publish max and risk category, or explicitly declare none required |
| `susu.commission.reverse` | tenant, branch, actor | Earned commission reversed without second signature | No amount floor; maker-checker applies | No threshold configured | Publish max and risk category, or explicitly declare none required |
| `finance.daily_account.correct` | tenant, branch, actor | Day's cash and float figures rewritten after close | **Yes** — one independent approval and step-up | No threshold configured; floor enforced | Publish max and risk category, or explicitly declare none required |
| `branch.transfer.create` | tenant, branch, actor | Float reserved or requested without owner sight | No amount floor; policy can require second person | No threshold configured | Publish max and approval requirement, or explicitly declare none required |
| `branch.transfer.approve` | tenant, branch, actor | Reserved float posted and destination credited | No amount floor; initiator cannot approve; policy can add approval | No threshold configured | Publish max, step-up and approval requirement, or explicitly declare none required |
| `branch.balance.declare` | tenant, branch, actor | Declared position replacing ledger-derived expected figure | No amount floor; policy can require independent approval | No threshold configured | Publish variance ceiling and approval requirement, or explicitly declare none required |
| `finance.reconciliation.adjust` | tenant, branch, actor | Discrepancy written off or adjusted; ledger truth changed | No amount floor; proposal always independently approved before apply | No threshold configured | Publish max and risk category, or explicitly declare none required |

## Owner decision summary — all ten in one place

Every row below is unresolved. The mandatory floor applies now, whether or not
the owner publishes a value. "No decision" is not approval.

| # | Operation | Mandatory floor already enforced | The specific owner choice required |
| --- | --- | --- | --- |
| D1 | `susu.withdrawal` | One independent approval + step-up | Publish max amount, daily cumulative ceiling and risk category, **or** declare none required |
| D2 | `susu.withdrawal.reverse` | Independent approval (self-approval refused) | Publish max amount and risk category, **or** declare none required |
| D3 | `susu.contribution.reverse` | Independent approval (self-approval refused) | Publish max amount and risk category, **or** declare none required |
| D4 | `susu.remittance.reverse` | Independent approval (self-approval refused) | Publish max amount and risk category, **or** declare none required |
| D5 | `susu.commission.reverse` | Independent approval always required + step-up purpose binding | Publish max amount and risk category, **or** declare none required |
| D6 | `finance.daily_account.correct` | One independent approval + step-up, revision guard | Publish max correction magnitude and risk category, **or** declare none required |
| D7 | `branch.transfer.create` | Source float reserved once; policy may add a second signature | Publish max transfer amount and whether a second signature is required, **or** declare none required |
| D8 | `branch.transfer.approve` | Initiator cannot approve; policy may add a second signature | Publish max, step-up requirement and approval count, **or** declare none required |
| D9 | `branch.balance.declare` | Reason mandatory; ledger-derived expected figure stored | Publish variance ceiling and whether independent approval is required, **or** declare none required |
| D10 | `finance.reconciliation.adjust` | Proposal always independently approved before apply | Publish max adjustment amount and risk category, **or** declare none required |

Also owner-controlled and still undecided: whether any tenant may use the
single-administrator exception (currently off by default, reasoned,
step-up-bound, audited and owner-notified), and whether a verified production
data audit is authorised before any `tenantId NOT NULL` migration.

## Recording an owner decision

Owner decisions must be recorded in the repository with date and signatory
identity, or in the owner's approved governance system and referenced here.
No synthetic value may be published to a real business policy. A missing entry
must never be treated as approval of a threshold or of a one-person posting.
