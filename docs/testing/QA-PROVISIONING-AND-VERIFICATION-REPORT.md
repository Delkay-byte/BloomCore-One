# MaaCash 3.0 — QA provisioning and operational verification report

Date: 30 November 2026. Branch: `feat/maacash-enterprise-controls-phase2`.
Verified Phase 2 commit: `0a217fddac7b7974975fffbedfc0207aaf25f8e4`.
All records in this report are synthetic. No credentials, tokens or connection
secrets are recorded here.

## 1. Starting state and existing resources

Investigation before provisioning found:

| Item | Finding |
| --- | --- |
| PR #77 | OPEN, unmerged, head `87890fb…`, six CI checks pass |
| PR #78 | OPEN, unmerged, base Phase 1 branch, head `0a217fd…`, six CI checks pass |
| QA generator | Implemented and unit-tested |
| QA tenant specification | Written in `docs/testing/QA-DEMONSTRATION-DATA.md` |
| Dedicated QA database | Not found in repo config, GitHub secrets/variables or deployment files |
| Persistent QA business | Not found; local SQLite DBs had zero `QA-DEMO` rows |
| Prior synthetic tenants | `LOCAL-LIVE-01` and pentest `PT-A`/`PT-B` exist but are unrelated fixtures |
| Render infrastructure | `RENDER_API_KEY` was set but Render API returned HTTP 401; no workspace ownership verified |
| Local PostgreSQL | Authorised local cluster on loopback `127.0.0.1:55499` available |

Distinction: generator implemented; QA plan documented; no dedicated QA
database provisioned; no generator run against a QA application; no persistent
QA business accessible through a deployed app.

## 2. Provisioned environment

| Item | Actual value |
| --- | --- |
| Application URL | `http://localhost:3102` (loopback HTTP; external HTTPS deployment blocked) |
| Build commit | `0a217fd…` Phase 2 head, production build |
| Database | `maacash_qa` on local PostgreSQL 18, loopback `127.0.0.1:55499`, UTF8 |
| Database identity | New empty database before seeding; 0 public tables; no production data |
| Migrations | 85 applied; `migrate status` up to date; `migrate diff` no difference |
| Environment identity | Tenant name `MaaCash Demonstration Co. (synthetic)`, code `QA-DEMO` |
| Runtime role | `maacash_qa_app`, NOSUPERUSER, DML only, not in retention role |
| Migration role | `postgres` table owner used for the isolated rehearsal; FD-6 boundary unchanged |
| Retention role | `maacash_audit_maintenance`, not granted to app role |
| Reset role | `maacash_qa_reset`, member of `maacash_audit_maintenance`, not used in this run |
| HTTPS | Self-signed loopback proxy built; browser rejected untrusted certificate. No external HTTPS deployment was authorised. |

Render API key present but unauthorised (401). No new billable service was
created. No production or staging service was modified.

## 3. Synthetic business seeding

Dry run first, then one-time apply, then safe idempotent re-run.

| Evidence | Value |
| --- | --- |
| Batch | `QA-DEMO:standard:qa-demo-tenant` |
| Tenant id | `qa-demo-tenant` |
| Profile | `standard` |
| First apply | `created: true` |
| Re-run | `created: false`; counts and totals unchanged |
| Branches | 5 |
| Users | 12 (2 admins, 5 collectors, 5 workers/supervisors) |
| Customers / accounts | 100 / 100 |
| Contributions | 540 total (520 active + 20 seeded reversals) |
| Withdrawals | 60 |
| Commissions | 60 |
| Remittances | 20 |
| Daily accounts | 60 |
| Discrepancies / disputes | 15 / 10 |
| Approval rows seeded | 6 |
| Audit rows seeded | 900 |

Unsupported or short of the proposed target: no 3rd administrator, 12
collectors, 5 MoMo agents or 4 Susu products are modelled by the current
generator; no `stress` profile exists. They were not fabricated.

## 4. Accounts and permissions

Two genuinely distinct synthetic administrators were used:

- Maker: `qa-admin-a@demo.invalid`
- Independent approver: `qa-admin-b@demo.invalid`

Both signed in through the real `/admin/login` interface in separate browser
sessions. Synthetic QA staff passwords were generated outside the repository
and are not recorded. The app runtime used the least-privilege `maacash_qa_app`
role. The maker did not see an approval action on their own queued operation.
Collector/supervisor roles exist but were not used as independent approvers.

## 5. Operational walkthrough

Evidence files: `qa-withdrawal-results.json`, `qa-ops-results2.json`,
`qa-approve-results.json` (agent-local evidence, not committed).

| Operation | Route | Status | Evidence |
| --- | --- | --- | --- |
| `susu.withdrawal` | `/susu/admin/withdrawals` → `/susu/admin/approvals` | **Verified end to end** | Maker request with invalid step-up refused; correct step-up; held; independent approver applied once; fresh-session persistence |
| `susu.withdrawal.reverse` | `/susu/admin/approvals` | **Verified from seeded queue** | Seeded pending/expired/rejected/consumed states present; one queued reversal consumed by independent approver in the withdrawal flow |
| `susu.contribution.reverse` | `/susu/admin/contributions` → approvals | **Verified end to end** | Reason + bound step-up; queued; approver B applied; 1 new reversal row linked to original |
| `susu.remittance.reverse` | `/susu/admin/remittances` → approvals | **Verified end to end** | Reason + bound step-up; queued; approver B applied; remittance status `reversed` |
| `susu.commission.reverse` | no request UI | **NOT SUPPORTED** | Action and queue dispatcher exist, but no application screen creates the request |
| `finance.daily_account.correct` | `/admin/history/[id]/correct` | **Not exercised in this run** | Route exists; seeded daily accounts have zero closing figures; needs a targeted scenario |
| `branch.transfer.create` | `/admin/transfers` | **Submitted, not independently approved** | Authorised form submit created 1 transfer row; no approval UI path verified for this row |
| `branch.transfer.approve` | `/admin/transfers` / approvals | **Not verified end to end** | Initiator guard exists in code; no separate approver posting observed in QA |
| `branch.balance.declare` | `/admin/transfers` | **Submitted** | 1 declaration row with reason; expected/declared/variance stored |
| `finance.reconciliation.adjust` | `/susu/admin/reconciliation` | **NOT SUPPORTED** | Workspace has session review only; no proposal screen calls `proposeReconciliationAdjustment` |

Queue cards displayed target, branch, policy reference, fingerprint, reason,
requester and expiry before step-up. Persisted state was checked from PostgreSQL
after browser sessions.

## 6. Reconciliation and financial integrity

After the verified workflows:

| Measure | Value |
| --- | ---: |
| Active contributions | GH₵ 7,800.00 |
| Active withdrawals | GH₵ 900.00 |
| Active commission | GH₵ 900.00 |
| Active remittances | GH₵ 4,730.00 |
| Pending approvals | 3 |
| Consumed approvals | 3 |
| Audit rows | 928 |
| Contribution reversals | 21 (20 seeded + 1 QA) |
| Remittances reversed | 1 |
| Branch transfers | 1 |
| Balance declarations | 1 |
| Commission reversals | 0 |
| Reconciliation adjustments | 0 |

No unexplained difference was found in the totals above. Pending approvals did
not change posted balances. No duplicate posting was observed. Full ledger
reconciliation remains partial because commission reversal and reconciliation
adjustment have no UI path in this build.

## 7. Security and isolation

- Runtime app role is NOSUPERUSER and not a member of `maacash_audit_maintenance`.
- Reset role is a member of the retention role and was not used.
- Direct `DELETE` on `AuditLog` as the app role was refused by the append-only
  trigger: `audit trail is append-only: DELETE on AuditLog requires membership of
  maacash_audit_maintenance`.
- Maker self-approval action was not presented in the queue.
- Invalid step-up password was refused during withdrawal.
- Cross-tenant, cross-branch and expired-replay tests were not run live against
  this single-tenant QA environment; engineering suites cover them.
- FD-6 remains accepted: table owner/superuser boundary is unchanged.

## 8. Defects and blocked tests

| Item | Status |
| --- | --- |
| External HTTPS QA deployment | BLOCKED — Render API key returned 401; no authorised workspace/service verified |
| `susu.commission.reverse` | Defect — no request screen |
| `finance.reconciliation.adjust` | Defect — no proposal screen |
| `branch.transfer.approve` | Blocked in QA — no independent approver posting verified end to end |
| `finance.daily_account.correct` | Not exercised — needs a seeded non-zero daily account scenario |
| Cross-tenant / cross-branch live tests | Not run — only one QA tenant provisioned |
| Owner GH₵ thresholds | Outstanding — see `docs/security/FINANCIAL-THRESHOLD-DECISION-REGISTER.md` |
| Business validation | `NOT YET VALIDATED` — synthetic data only |

## 9. Acceptance effect

The persistent synthetic business was seeded and is reachable through the
running loopback application. Separate maker and approver sessions completed
real workflows for withdrawal, contribution reversal and remittance reversal.
This is operational evidence, not business evidence. No scores are increased:
the canonical scorecard remains 0 GREEN, 14 AMBER, 3 RED, 60/85 (70.6%). Phase 2
is not COMPLETE.
