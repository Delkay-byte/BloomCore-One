# MaaCash 3.0 — Phase 2 workflow completion report

Date: 30 November 2026. Branch: `feat/maacash-enterprise-controls-phase2`.
Persistent QA tenant: `qa-demo-tenant`; seed batch
`QA-DEMO:standard:qa-demo-tenant`. All records are synthetic. This report
contains no credentials or connection secrets.

## 1. Starting state and gap investigation

Verified before changes: PR #77 and #78 open and unmerged; Phase 2 head
`3c4b099d4255ce588c0daee69f23f597038c480f`; CI run `46485305174` all six jobs
passed. QA application `http://localhost:3102` and database `maacash_qa` were
available and the original seed batch was preserved.

Investigation found the shared engine, registry, step-up, approval consumption
and PostgreSQL services already existed. Missing pieces were user-facing paths
and one source-binding defect:

- Commission reversal: no commission listing/request screen; the service also
  allowed one-admin posting when no policy row existed.
- Reconciliation adjustment: no proposal screen; detection emits snake_case
  entity types (`collector_remittance`) that the pure proposal helper did not
  map.
- Branch transfer approval: no approve button on the administrator transfer
  board.
- Daily-account correction: route and action existed, but no non-zero QA
  scenario existed.
- Withdrawal reversal: full UI and action existed; no fresh lifecycle had been
  executed.

Canonical operation key resolved: `finance.daily_account.correct` is the single
authoritative identity in the registry, engine, actions, docs and tests. No
`susu.daily_account.correct` identity exists in the repository. No second
operation identity was introduced.

## 2. Narrow code changes

1. `src/lib/actions/commission-reversal.actions.ts` adds
   `listCommissionsForReversal()` (tenant-scoped, un-reversed only) and makes
   independent approval intrinsic: `decideDualControl` is always consulted, so
   no owner policy can turn separation of duties off.
2. `src/app/susu/admin/commissions/` adds the commission listing and reversal
   request screen, linked from the Susu navigation.
3. `src/lib/finance/reconciliation-proposal.ts` derives the adjustment proposal
   from server-held reconciliation lines, including snake_case entity types.
   Only reason and evidence are browser-authored.
4. `src/app/susu/admin/reconciliation/sessions/[id]/page.tsx` adds the proposal
   section with source record, declared/expected figures, reason and evidence.
5. `src/lib/actions/branch-transfer.actions.ts` adds `getTransferActorId()`.
   `src/app/admin/(workspace)/transfers/page.tsx` shows an Approve action only
   to a different administrator and confirms it with the correct step-up
   purpose.

No new approval engine, no policy values and no new financial business logic
were introduced.

## 3. Operational evidence

Separate browser contexts were used for maker `qa-admin-a@demo.invalid` and
approver `qa-admin-b@demo.invalid`; worker contexts used
`qa-supervisor-1@demo.invalid` and `qa-supervisor-2@demo.invalid`.

| Operation | Route | Result | Persisted evidence |
| --- | --- | --- | --- |
| `susu.commission.reverse` | `/susu/admin/commissions` → approvals | End to end | 1 compensating commission linked to original; approval consumed with maker/approver/policy/hash |
| `finance.reconciliation.adjust` | session detail → approvals | End to end | 1 applied adjustment linked to a real `CollectorRemittance` source and discrepancy |
| `branch.transfer.create` / `.approve` | `/admin/transfers` → `/worker/transfers` | End to end | Accra → Kumasi cash 20 approved by B, dispatched, received and completed; source position 180 after transfer |
| `finance.daily_account.correct` | `/worker/daily/[id]` → `/admin/history/[id]/correct` → approvals | End to end | New non-zero daily account (opening 100/50, submitted 90/60) corrected to closing cash 95 and approved |
| `susu.withdrawal.reverse` | `/susu/admin/withdrawals` → approvals | End to end | Fresh reversal of completed withdrawal linked to original; balance restored |

Previously verified operations remain: withdrawal, contribution reversal,
remittance reversal. Balance declaration was submitted again with a valid
reason. No original seed record was reset or overwritten; the new daily account
is an incremental scenario with traceable id `cmx3pyzm2001otguav0l0smc8`.

## 4. Financial reconciliation after workflows

| Measure | Value |
| --- | ---: |
| Commission reversals | 1 |
| Applied reconciliation adjustments | 1 |
| Completed branch transfers | 1 |
| Corrected daily-account closing cash | GH₵ 95.00 |
| Withdrawal reversals | 1 |
| Consumed approvals | 7 |
| Audit rows | 994 |

No unexplained difference found. Pending approvals did not change posted
balances. Source records remain linked to reversals and adjustments.

## 5. Owner decisions

All ten GH₵ thresholds remain unpublished in
`docs/security/FINANCIAL-THRESHOLD-DECISION-REGISTER.md`. No synthetic amount
was published to the real business policy and the single-administrator
exception remains disabled. External HTTPS QA deployment remains blocked by
the unauthorised Render API key (HTTP 401) and absent workspace ownership.

## 6. Acceptance effect

All ten registry operations now have a real user-facing request and application
path in the QA application. Scores are not increased: operational evidence is
synthetic and single-tenant, cross-tenant live tests and owner thresholds remain
outstanding, and business evidence remains `NOT YET VALIDATED`. Phase 2 remains
CONDITIONALLY COMPLETE; Phase 3 remains blocked.
