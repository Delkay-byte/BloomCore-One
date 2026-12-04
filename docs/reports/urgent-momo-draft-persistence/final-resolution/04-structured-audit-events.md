# 04 - Structured audit events

## The gap

Render logs for production over three days returned 20 matches each for ordinary activity (`Running`, `Ready`, `Next.js`) and **0** matches for `opening balance`, `Explain the difference`, `shortage` and `could not be submitted`. The filter worked; the events did not exist. A refused save or submission left no server-side trace, so frequency, affected agents and branches were unmeasurable.

## What is recorded now

Written through `createAuditLog()` (the existing append-only audit table). Every attempt ends in exactly one event - the rejection row below, or the existing in-transaction success row.

| Action | When | `ruleId` |
|---|---|---|
| `daily_account.draft_save_rejected` | a save is refused | `invalid_input`, `opening_balance_explanation_too_long`, `draft_not_editable` |
| `daily_account.submission_rejected` | a submission is refused | `opening_balance_explanation_required`, `shortage_explanation_required`, `account_empty`, `shift_required`, `actor_proof_required` |
| `daily_account.updated` | save committed | `outcome: "succeeded"`, `openingExplanationPresent` |
| `daily_account.submitted` | submission committed | `outcome: "succeeded"` |

## Fields

On the row: `userId`, `tenantId`, `branchId`, `entityId`, `entityType: "daily_account"`, `action`, `createdAt`, plus the actor name/role snapshot the audit helper already takes.

In `details` (JSON): `operation` (`draft_save` | `submit`), `outcome` (`rejected` | `succeeded`), `ruleId`, `businessDate` (`YYYY-MM-DD`), `correlationId` (one UUID per attempt).

## Deliberately absent

Opening and closing amounts, transaction amounts, the raw explanation text, passwords, tokens, PoP secrets and any personal data beyond the identifiers the audit table already holds. The existing `daily_account.updated` row keeps its pre-existing financial aggregates; the new refusal rows contain none.

## Why a refused save cannot break the save

`createAuditLog()` catches and logs its own failure. Refusal telemetry must never turn into a second failure mode for an agent whose save is already being rejected. Committed financial mutations keep using `createAuditLogTx()`, which participates in the transaction so a committed posting can never exist without its audit row. No new logging mechanism was introduced.

## Distinguishing the two refusals

Different action names (`draft_save_rejected` vs `submission_rejected`) and different `ruleId` values. A query for `opening_balance_explanation_required` now counts exactly the submissions blocked by that rule; a draft save never produces it, because the draft save no longer applies that rule.

## Verified

Three assertions in `tests/daily-account-opening-explanation.test.ts` cover the event shape: actor, tenant, branch, entity, `ruleId`, `businessDate`, `correlationId`; the two actions staying distinct; and no amount or explanation text appearing in `details`.
