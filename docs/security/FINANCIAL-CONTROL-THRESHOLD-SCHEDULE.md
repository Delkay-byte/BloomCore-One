# MaaCash financial-control threshold schedule

Programme: **MaaCash 3.0 — Phase 2, complete financial control coverage.**
Status of this schedule: **owner values are unpublished.** Every GH₵ field
below is marked `NOT PUBLISHED — owner decision required`; no value in this
document is a recommendation, a default or an invented policy. The engine
keeps the mandatory approval floor even when no policy row exists.

Source of truth: `src/lib/finance/control-policy.ts`
(`FINANCIAL_OPERATIONS`, `evaluateControlPolicy`, `MANDATORY_APPROVAL_OPERATIONS`).

## 1. Fields an owner configures

| Field | Meaning | Integer rule | Effect when absent |
| --- | --- | --- | --- |
| `minAmountPesewa` | Lowest amount the rule applies to. Below it the rule does not contribute. | Whole pesewa, `>= 0` | Rule applies from zero. |
| `maxAmountPesewa` | Amount at or above which the rule applies. Above the strictest configured ceiling the operation is blocked. | Whole pesewa, `> 0`, at least `minAmountPesewa` | No amount ceiling from this rule. |
| `dailyCumulativeLimitPesewa` | Total already posted today for the same operation and scope above which the operation is blocked. Only supported for operations whose daily total the build can prove (`susu.withdrawal`). | Whole pesewa, `> 0` | No daily cap; a configured cap with an unprovable total fails closed. |
| `riskCategory` | Owner's label for the band: `routine`, `elevated`, `high_value`, `critical`. Informational for the decision; it does not weaken any floor. | One of the four literals | `routine`. |
| `requiredApprovals` | Independent administrators required. The build supports `0` or `1`; the mandatory floor raises the effective answer to `1` for `susu.withdrawal` and `finance.daily_account.correct`. | Integer `0..1` | `0`, then the mandatory floor is applied. |
| `requireStepUp` | Require a fresh step-up grant bound to the operation and payload. Mandatory operations force this to `true`. | Boolean | `false`, then the mandatory floor is applied. |
| `allowSingleAdministratorException` | Permit the one-administrator exception when no second administrator exists. It still needs a written reason of at least ten characters, step-up, an audit row and an owner notification; it is not enabled by default and is not granted to new tenants. | Boolean | `false` (fail closed when a second administrator is required and absent). |
| `effectiveFrom` / `effectiveTo` | The period in which the version applies. A superseded or expired version cannot decide a new operation. | Timestamps | Effective immediately when published; no end date. |

Precedence is strictest-wins across tenant, branch and actor scopes. A narrower
scope can add a requirement; it cannot relax a stricter business-wide rule.

## 2. Operation schedule

| # | Operation | What a threshold controls | Supported scope | Default with no owner row | Consequence of breach | Published owner value |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `susu.withdrawal` | Maximum withdrawal, daily cumulative cash out, risk band, step-up and independent approval. | tenant, branch, actor | Direct posting for a single administrator **except** the mandatory floor: one independent approval plus step-up, or the governed exception. | Blocked before posting; no cash movement; the approval cannot be consumed. | **NOT PUBLISHED — owner decision required** |
| 2 | `susu.withdrawal.reverse` | Maximum reversal amount, risk band and whether a second administrator applies. | tenant, branch, actor | One request, independent approval and apply; no amount ceiling. | Reversal is refused or left pending; the original posted withdrawal is unchanged. | **NOT PUBLISHED — owner decision required** |
| 3 | `susu.contribution.reverse` | Maximum reversed contribution, risk band and approval requirement. | tenant, branch, actor | One request, independent approval and apply; no amount ceiling. | Reversal is refused or left pending; the original contribution is unchanged. | **NOT PUBLISHED — owner decision required** |
| 4 | `susu.remittance.reverse` | Maximum reversed remittance, risk band and approval requirement. | tenant, branch, actor | One request, independent approval and apply; no amount ceiling. | Reversal is refused or left pending; the remittance and its ledger effects remain. | **NOT PUBLISHED — owner decision required** |
| 5 | `susu.commission.reverse` | Maximum reversed commission, risk band and approval requirement. | tenant, branch, actor | One request, independent approval and apply; no amount ceiling. | Reversal is refused or left pending; the commission stays posted and no false reversal row is written. | **NOT PUBLISHED — owner decision required** |
| 6 | `finance.daily_account.correct` | Maximum correction, risk band, step-up and independent approval. | tenant, branch, actor | Mandatory floor: one independent approval plus step-up; no amount ceiling. | Correction is refused or left pending; the daily account snapshot is not changed. | **NOT PUBLISHED — owner decision required** |
| 7 | `branch.transfer.create` | Maximum transfer requested, risk band and whether a second administrator must release the reservation. | tenant, branch, actor | Direct request by an authorised branch user; no amount ceiling. With a policy, pending approval before the reservation becomes `requested`. | Transfer is refused or held; no reservation is consumed by the second path. | **NOT PUBLISHED — owner decision required** |
| 8 | `branch.transfer.approve` | Maximum transfer approved, risk band, step-up and independent approval for the posting step. | tenant, branch, actor | Direct approval by an authorised branch user; no amount ceiling. With a policy, independent approval before the transfer posts. | Approval is refused or left pending; source float stays reserved and destination is not credited. | **NOT PUBLISHED — owner decision required** |
| 9 | `branch.balance.declare` | Maximum declared position change, risk band and approval requirement. | tenant, branch, actor | Direct declaration by an authorised user; no amount ceiling. With a policy, proposal plus independent approval before the declaration takes effect. | Declaration is refused or left pending; the prior declared position is unchanged. | **NOT PUBLISHED — owner decision required** |
| 10 | `finance.reconciliation.adjust` | Maximum adjustment amount, risk band, step-up and independent approval for the adjustment record. | tenant, branch, actor | Proposal plus independent approval before the adjustment is recorded; no amount ceiling. | Adjustment is refused or left pending; the discrepancy and source ledger are unchanged. | **NOT PUBLISHED — owner decision required** |

## 3. Floor status

| Operation | Mandatory independent approval? | Mandatory step-up? | Can an owner remove it? |
| --- | --- | --- | --- |
| `susu.withdrawal` | **Yes** | **Yes** | No. A draft with `requiredApprovals < 1` is rejected and the evaluator floors the result. |
| `finance.daily_account.correct` | **Yes** | **Yes** | No. Same floor. |
| All other eight operations | No, unless the owner publishes a rule | No, unless the owner publishes a rule or the operation's own control requests it | An owner may add approval/step-up; a narrower scope may not remove a stricter one. |

## 4. Why the values are blank

Publishing a GH₵ ceiling is an owner decision, not an engineering default.
The owner has not recorded values for this build, so every row above says so
rather than guessing. Until values are published:

- the mandatory floor still applies to withdrawals and daily-account corrections;
- an absent row never silently removes that floor;
- a configured daily cap that cannot be proven blocks rather than guesses;
- the policy screen shows `Draft — not effective` until a draft is published;
- every posted operation cites the policy version ids (or the synthetic
  `baseline:mandatory-approval` rule) that decided it.

## 5. Owner decision record

| Decision | Value | Date | Recorded by |
| --- | --- | --- | --- |
| Publish GH₵ ceilings for the ten operations | **Outstanding** | — | Owner |
| Approve the one-administrator exception for any tenant | **Outstanding; not enabled by default** | — | Owner |
| Set risk categories and effective dates | **Outstanding** | — | Owner |

Nothing in this schedule authorises production use. The values must be
published through the policy administration screen after the owner records
them.