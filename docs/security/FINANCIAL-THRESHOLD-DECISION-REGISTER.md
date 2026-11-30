# MaaCash 3.0 — owner financial threshold decision register

Status: **owner decisions outstanding.** No GH₵ value has been published. This
register is not a policy implementation and contains no invented amounts. The
mandatory maker-checker floor applies whether or not a threshold is configured.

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

## Recording an owner decision

Owner decisions must be recorded in the repository with date and signatory
identity, or in the owner's approved governance system and referenced here.
No synthetic value may be published to a real business policy. A missing entry
must never be treated as approval of a threshold or of a one-person posting.
