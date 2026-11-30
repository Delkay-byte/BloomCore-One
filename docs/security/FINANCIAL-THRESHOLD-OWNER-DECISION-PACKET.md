# MaaCash 3.0 — owner threshold decision packet (D1–D10)

Status: **all ten decisions outstanding.** No GH₵ value has been published, and
none may be inferred from this document. This packet is an index over
`docs/security/FINANCIAL-THRESHOLD-DECISION-REGISTER.md`; the register remains
authoritative for fields and history.

Nothing in this packet is a financial-risk recommendation. Choosing an amount,
a ceiling, a risk category or a waiver is the owner's decision alone.

## What is configurable, and what cannot be switched off

Every operation already enforces a mandatory floor regardless of policy:

- server-side authentication and tenant scoping (`requireTenantAdmin*`);
- the shared maker-checker engine (`decideDualControl`,
  `consumeFinancialApproval`) with single-use, payload-bound approvals;
- step-up grants bound to operation, target and payload context;
- initiator separation where the operation moves money between branches or
  rewrites posted figures;
- append-only audit attribution;
- PostgreSQL uniqueness, reservation and revision guards.

A policy row can only add ceilings, risk categories, scope or an owner-governed
exception. It can never remove the floor. `requiredApprovals = 0` is raised to
`1` wherever the floor applies. The single-administrator exception stays
disabled unless the owner separately authorises it through the documented
process; it is reasoned, step-up bound, audited and off by default.

| Field | What the owner sets | Effect if left unset |
| --- | --- | --- |
| `minAmountPesewa` | Lowest amount the rule applies to | Rule applies to every amount |
| `maxAmountPesewa` | Ceiling; above it the operation is **blocked** | No ceiling beyond the floor |
| `dailyCumulativeLimitPesewa` | Daily total ceiling (only `susu.withdrawal` supports it in this release) | No daily ceiling |
| `riskCategory` | `routine` / `elevated` / `high_value` / `critical` | Reported as unconfigured |
| `requireStepUp` | Fresh step-up bound to the payload | Floor still decides where step-up is mandatory |
| `requiredApprovals` | `0` or `1` (floor raises to `1` where listed) | Floor answer applies |
| `allowSingleAdministratorException` | Owner-only break-glass | Disabled |
| `scopeType` / `scopeId` | `tenant`, `branch` or `actor` | No row, no scope |
| `effectiveFrom` / `effectiveTo` | Version lifetime | No published version |
| `changeReason` | Mandatory explanation | A version cannot be saved |

## D1–D10

| # | Operation | Mandatory floor (cannot be waived) | Additional thresholds available | Owner decision required | If the owner waives an additional threshold | Blocks Phase 2 completion? |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | `susu.withdrawal` | One independent approval **and** step-up; approver cannot pay | Max amount, daily cumulative ceiling, risk category, scope, exception | Publish values **or** explicitly declare none required | Withdrawal stays operable; no ceiling beyond the floor; capability D stays unresolved until the declaration is recorded | **Yes** (capability D) |
| D2 | `susu.withdrawal.reverse` | Independent approval; self-approval refused | Max amount, risk category, scope | Publish **or** declare none required | No ceiling; maker-checker, step-up and audit remain | **Yes** (D) |
| D3 | `susu.contribution.reverse` | Independent approval; self-approval refused | Max amount, risk category, scope | Publish **or** declare none required | No ceiling; all floor controls remain | **Yes** (D) |
| D4 | `susu.remittance.reverse` | Independent approval; self-approval refused | Max amount, risk category, scope | Publish **or** declare none required | No ceiling; all floor controls remain | **Yes** (D) |
| D5 | `susu.commission.reverse` | Independent approval **always**; step-up bound to purpose and amount | Max amount, risk category, scope | Publish **or** declare none required | No ceiling; the approval requirement cannot be disabled by policy | **Yes** (D) |
| D6 | `finance.daily_account.correct` | One independent approval **and** step-up; revision guard; immutable snapshot | Max correction magnitude, risk category, scope | Publish **or** declare none required | No ceiling; revision and approval controls remain | **Yes** (D) |
| D7 | `branch.transfer.create` | Source float reserved once; available-balance check; audit | Max amount, whether a second signature is required, scope | Publish **or** declare none required | No ceiling; reservation and balance checks remain | **Yes** (D) |
| D8 | `branch.transfer.approve` | Initiator cannot approve; step-up bound to amount; single application | Max amount, step-up requirement, approval count, scope | Publish **or** declare none required | No ceiling; initiator separation and single-application remain | **Yes** (D) |
| D9 | `branch.balance.declare` | Mandatory reason; ledger-derived expected figure and variance stored | Variance ceiling, whether independent approval is required, scope | Publish **or** declare none required | No variance ceiling; reason and expected-figure derivation remain | **Yes** (D) |
| D10 | `finance.reconciliation.adjust` | Proposal **always** independently approved before apply; source-record binding | Max adjustment amount, risk category, scope | Publish **or** declare none required | No ceiling; the independent approval cannot be removed | **Yes** (D) |

## The distinction that must not be lost

"Declare none required" is a legitimate owner decision and is **not** the same
as silence. Silence leaves the operation unconfigured and must never be read as
approval of unlimited amount or of one-person posting. Either way, no mandatory
control listed above is removed.

## Recording a decision

A decision must be recorded in this repository with date and signatory identity,
or in the owner's approved governance system and referenced here. Published
policy versions are immutable; a later change is a new version with a new
`changeReason`, and postings cite the version ids that were effective.

## Other owner decisions tracked alongside D1–D10

1. Whether any tenant may use the single-administrator exception (currently off).
2. Whether a verified production data audit is authorised before any future
   `tenantId NOT NULL` migration.
3. Authorisation of an external HTTPS QA deployment (see
   `docs/deployment/MAACASH-QA-HTTPS-REQUIREMENT.md`).
