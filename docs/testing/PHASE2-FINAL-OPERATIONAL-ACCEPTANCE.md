# MaaCash 3.0 — Phase 2 final operational acceptance

Date: 30 November 2026. Branch: `feat/maacash-enterprise-controls-phase2`.
Persistent QA tenant: `qa-demo-tenant` (`QA-DEMO`, "MaaCash Demonstration Co.
(synthetic)", ACTIVE, created 2026-11-30 18:05:50). Seed batch
`QA-DEMO:standard:qa-demo-tenant` preserved. Every record referenced here is
synthetic. This document contains no credentials, session tokens, cookies or
connection secrets.

## A. Git and CI state at the start of this assignment

| Item | Value |
| --- | --- |
| Repository | `Delkay-byte/BloomCore-One` |
| Branch | `feat/maacash-enterprise-controls-phase2` |
| Head at start | `81ca73b564469ef6fa92baf65395ab4cc31ec9a9` (docs commit on top of `171d329`) |
| PR #78 | OPEN, base `feat/maacash-enterprise-controls-phase0-phase1`, head `81ca73b`, MERGEABLE, no review decision |
| PR #77 | OPEN, head `87890fb7850eb6d816209ddbc0c0a53a0e10b323` |
| CI on `81ca73b` | run `46508271446`, six jobs, all pass (CodeQL, dependency review, mobile/offline-shell, PostgreSQL rehearsal, SQLite generate/lint/typecheck/test/build, secret scan) |
| CI on `8f726e0` | run `46527891876`, six jobs, all pass (CodeQL 2m34s, dependency review 1m09s, mobile/offline-shell 5m03s, PostgreSQL rehearsal 2m23s, SQLite generate/lint/typecheck/test/build 9m57s, secret scan 0m13s) |
| CI on `ee2d60d` (docs-only successor) | run `46530127515`, six jobs, all pass (CodeQL 3m23s, dependency review 1m03s, mobile/offline-shell 6m37s, PostgreSQL rehearsal 2m11s, SQLite generate/lint/typecheck/test/build 9m42s, secret scan 0m11s). Further commits on this record are documentation-only, so build, typecheck, test and mobile results carry over unchanged. |
| Working tree | no tracked modifications; untracked temporary artefacts and two new owner documents |

The previous report's head `171d329` was no longer the branch tip: a
documentation commit `81ca73b` had been added. It was treated as the new
baseline; nothing was rewritten, reset or force-pushed.

## B. QA environment integrity

- Database `maacash_qa` on the loopback PostgreSQL 18 cluster (port 55499),
  reached with trust authentication; no credential recorded.
- Tenant still `QA-DEMO`, name "MaaCash Demonstration Co. (synthetic)", status
  ACTIVE, `createdAt` 2026-11-30 18:05:50 — never reset or recreated.
- Incremental scenario `qa-demo-tenant-daily-scenario-001` still exists, still
  status `reviewed`, and the `qa.scenario.daily_correction_created` audit row is
  still a single row (count 1). It was not recreated; it was corrected.
- Current volumes: 62 daily accounts, 541 contributions, 62 withdrawals,
  63 commissions, 1,015 audit rows.
- Application reachable at `http://localhost:3102` throughout; maker
  (`qa-admin-a@demo.invalid`) and approver (`qa-admin-b@demo.invalid`) were
  signed in through the normal login routes in separate browser contexts.

No audit history was deleted, no consumed approval was reused as new evidence,
and no financial balance was edited by hand.

## C. Branch transfer approval

Transfer `TRF-20261130-41AA36`, MTN float 20.00, Cape Coast Kotokuraba
(branch-5) → Kumasi Adum (branch-2), purpose "QA transfer 002".

| Step | Evidence |
| --- | --- |
| Requested | `qa-demo-tenant-user-admin-a`, 2026-11-30 18:26:48; audit `branch_transfer.created` |
| Maker view | list shows "Awaiting approval" and no Approve action; detail page exposes Approve, but the server refuses it |
| Self-approval refusal | step-up accepted, then "A transfer must be approved by a different administrator from the person who requested it."; transfer stayed `requested` |
| Independent approval | approver context `qa-admin-b` opened the detail, reviewed amount/maker/branches/reason, completed step-up, approved at 21:06:28 |
| Persistence | `status = approved`, `approvedById = qa-demo-tenant-user-admin-b`, `approvedAt = 2026-11-30 21:06:28.157` |
| Event history | `requested` (admin-a 18:26:48) → `approved` (admin-b 21:06:28), append-only |
| Audit | `branch_transfer.approved`, user admin-b, branch `qa-demo-tenant-branch-5`, details `approverDifferentFromInitiator: true`, `stepUpRequired: false`, payload hash present |
| Source position | `BranchAssetBalance` branch-5 mtn_float declared 150.00 (18:26:45); board shows declared 150.00 − reserved 20.00 = available 130.00 |
| Destination position | branch-2 mtn_float has no declared balance row; nothing is posted to the destination at approval |
| Fresh session | signed out, signed in again as `qa-admin-b` at `/admin/login`; detail still "Approved — awaiting dispatch", "Approved by QA Second Administrator" |

Approval is applied once: the transfer remains in one state, one `approved`
event exists, and a second approval is not offered after the state change. Float
movement to the destination happens at dispatch/receipt (proven by the earlier
`TRF-20261130-EA9D39`), not at approval — approval reserves, and the reservation
is visible on the board.

## D. Daily-account correction

Scenario `qa-demo-tenant-daily-scenario-001` (branch Accra Central), canonical
operation `finance.daily_account.correct`.

| Step | Evidence |
| --- | --- |
| Server figures on open | opening cash 500.00, opening e-cash 1,200.00, closing cash 610.00, closing e-cash 1,200.00, commission 0.00, debts collected 150.00, expenses 40.00 |
| Proposed correction | closing cash 610.00 → 635.00 and commission 0.00 → 25.00 (net +25.00 cash, 2,500 pesewa effect); reason recorded, review checkbox ticked |
| Maker | `qa-admin-a`; step-up accepted; response "Queued for a second administrator…" |
| Approval record | `cmx3rkdnk0042tguavtkk9qj6`, action `finance.daily_account.correct`, `amountMinor` 2500, `scopeBranchId` branch-1, `requestedBy` admin-a, payload snapshot `expectedRevision: 0`, expires 2026-12-01 21:12 |
| Pending integrity | account unchanged while pending: closing cash 610.00, commission 0.00, revision 0 |
| Approver | `qa-admin-b` on `/susu/admin/approvals`; card showed operation, maker email, branch, "No configured rule (platform floor/default applies)", payload fingerprint `fe7a0295ab42…`, effect, who may apply; approved 21:14:41 |
| Consumption | same approval row `consumed`, `approvedBy` admin-b, `consumedAt` 2026-11-30 21:14:41.293 |
| Result | revision 1; closing cash 635.00, commission 25.00, `calculatedDifference` 0.00 |
| History | `DailyAccountRevision` version 1 preserves the pre-correction snapshot (including closing 610.00 / commission 0.00) with `correctedById` admin-b and the reason |
| Refusal | the maker's own approval attempt in the queue returned "A different administrator must approve this correction."; the card stayed queued |

The authoritative figures were resolved server-side (the form arrived
pre-filled), and the request was bound to revision 0, so a changed revision
would have been refused.

## E. Fresh withdrawal reversal

Original withdrawal `qa-demo-tenant-withdrawal-041`, reference `QA-WD-0041`,
customer Kwesi Boateng (`QA-C-0042`), account `qa-demo-tenant-account-42`,
branch-2 Kumasi Adum: requested 40.00, commission 20.00, net 20.00, completed,
not previously reversed.

| Step | Evidence |
| --- | --- |
| Maker request | `qa-admin-a` reopened the completed withdrawal, entered a reason tied to the missing MoMo credit, step-up accepted; response "Queued for a second administrator…" |
| Approval record | `cmx3rr75m004gtguatplptea5`, `susu.withdrawal.reverse`, target `qa-demo-tenant-withdrawal-041`, `amountMinor` 2000, `scopeBranchId` branch-2, created 21:17:24 |
| Approver | `qa-admin-b` reviewed the card (operation, maker, branch, effect "restores the customer balance and reverses its commission") and approved at 21:20:40.871 |
| Reversal record | new row `cmx3rvet9004ptguazobhv3c6`, status `reversal`, `reversalOfId = qa-demo-tenant-withdrawal-041`, reference `REV-W-efd2bc007f33a2ca`, signed −40.00 requested / −20.00 commission / −20.00 net |
| Original | status `reversed`, `reversedAt` 2026-11-30 21:20:40.916, values preserved |
| Linkage | exactly one reversal row exists for that original |
| Balance restoration | account 42 contributions 100.00, signed withdrawal total 0.00, signed commission total 0.00 → the pre-withdrawal position |
| Audit | `susu.withdrawal_reversed`, user admin-b, 2026-11-30 21:20:40.921 |
| Fresh session | withdrawal list in a new session shows both rows: the reversal row (21:20) and the original marked "reversed" |

Refusals exercised:

- **Stale approval:** seeded `qa-demo-tenant-approval-002` (target already
  reversed) was approved through the queue with a valid password and was
  refused with "Only a completed withdrawal can be reversed." The approval
  remained `pending`, and no reversal row was created.
- **Cancel:** opening the reversal dialog at mobile size and cancelling before
  the password left no approval and no financial row (pending count unchanged).
- **Self-approval, changed payload, replay and rollback** are covered by the
  automated dual-control, payload-fingerprint and atomicity suites listed in J.

## F. Mobile verification

Viewport 390 × 844 (portrait phone) against the running application, exercised
by navigating, opening dialogs and reading rendered state — not screenshots
alone.

| Screen | Result |
| --- | --- |
| `/susu/admin/approvals` | no document overflow; cards stack; buttons 42px; inline confirm panel usable |
| Approver confirmation panel | password field and "Approve and apply once" full width and reachable |
| `/susu/admin/commissions` | select 260px wide with 61 options, reason field, 42px action; no overflow |
| Reconciliation session proposal | select and reason field 292px wide, no overflow; "Propose adjustment" 34px |
| `/admin/transfers` | board and history tables wider than the column but scroll inside their own container; page has no horizontal overflow |
| Transfer detail | no overflow; "Requested by QA Owner Administrator" / "Approved by QA Second Administrator" both visible |
| `/admin/history/…/correct` | all seven numeric fields full width (292px), values legible, Save/Cancel 42px |
| Withdrawal reversal dialog | 342 × 311 inside the viewport, reason field 294px, buttons 42px |
| Reversal step-up dialog | nested dialog spans the viewport (374 × 844) with full-width action buttons |

Observations (no blocking defect, no redesign attempted):

1. Nested financial dialogs (reason → step-up) on a phone take the full height;
   usable, but the step-up content sits far from the trigger.
2. Icon-only controls measure 26–36px, below the 44px touch guidance.
3. The approvals queue and the transfer detail page show the action affordance
   to the maker who raised the request; the server refuses it (proven in C and
   D), so this is a usability issue rather than a control bypass.
4. `/login` (role chooser) briefly did not finish hydrating — it kept its
   "Loading content…" skeleton and logged a React #418 mismatch — while
   `/admin/login` kept serving a working form and was used for sign-in. The
   running server's `.next` output was being replaced at that moment (the test
   suites rebuild it). After the rebuild and a restart of the QA server on the
   fresh build, `/login` renders the four role cards with no skeleton and no
   hydration error. Recorded as an environment/restart artefact, not a Phase 2
   control defect, and the QA application was left running on the final build.

## G. Threshold decision packet

`docs/security/FINANCIAL-THRESHOLD-OWNER-DECISION-PACKET.md` covers D1–D10
(`susu.withdrawal`, `susu.withdrawal.reverse`, `susu.contribution.reverse`,
`susu.remittance.reverse`, `susu.commission.reverse`,
`finance.daily_account.correct`, `branch.transfer.create`,
`branch.transfer.approve`, `branch.balance.declare`,
`finance.reconciliation.adjust`) with, per operation: the mandatory floor that
cannot be waived, the additional thresholds that are configurable, the decision
the owner must make, what happens if the owner explicitly waives an additional
threshold, which controls remain regardless, and whether the decision blocks
Phase 2 completion (`Yes — capability D`).

**All ten remain outstanding.** No GH₵ value was published or inferred. The
single-administrator exception remains disabled. Silence is explicitly not
approval: "declare none required" is a recorded owner decision and is different
from no decision.

## H. External HTTPS requirement

`docs/deployment/MAACASH-QA-HTTPS-REQUIREMENT.md` states the required workspace
ownership, application service, PostgreSQL resource and network access,
environment-specific secrets, TLS/domain configuration, database-role
separation, estimated resource requirements (marked as estimates), and the
owner action needed.

Not achieved: the previously supplied Render API key returned HTTP 401 and no
workspace or service ownership could be verified; no billable resource was
created and no alternative account was used. External HTTPS acceptance therefore
remains **unverified**, and all operational evidence above is loopback HTTP.

## I. Financial and audit reconciliation

| Measure | Before this assignment | After |
| --- | ---: | ---: |
| Consumed approvals | 7 | 9 |
| Pending approvals | 3 | 3 (all seeded, none newly created) |
| Audit rows | 994 | 1,015 |
| Commission reversals | 1 | 1 |
| Withdrawal reversals | 1 | 2 |
| Transfers approved/awaiting dispatch | 0 | 1 |
| Transfers completed | 1 | 1 |
| Daily accounts with a non-zero calculated difference | 0 | 0 (of 62) |

Workflow trace:

- Transfer `41AA36`: source record (branch-5 float reservation) → maker
  request 18:26:48 → approver admin-b 21:06:28 → single `approved` event →
  audit `branch_transfer.approved` with actor, branch, initiator-separation
  flag and payload hash. No destination posting before dispatch; no duplicate
  event.
- Daily correction: source account revision 0 → maker request (approval
  `cmx3rkdn…`) → approver admin-b consumption 21:14:41 → account revision 1 with
  a preserved snapshot → audit attribution to the approving administrator. The
  pending request never touched posted figures.
- Withdrawal reversal `041`: original completed withdrawal → maker request
  (approval `cmx3rr75…`) → approver admin-b 21:20:40 → one signed reversal row
  linked by `reversalOfId` → original marked `reversed`, values preserved →
  audit `susu.withdrawal_reversed`.

No duplicate posting, no approval replay, no orphan reversal, no unexplained
reservation, no cross-tenant record, no unapproved balance modification, and no
pending approval that had already changed a posted balance. Aggregates were not
adjusted to force agreement.

## J. Regression and engineering verification

Run on `81ca73b` with the working tree containing only this report, the two
owner documents and the scorecard addendum.

| Check | Command | Result |
| --- | --- | --- |
| Typecheck | `npm run typecheck` | exit 0 |
| Lint | `npm run lint` | exit 0 (no errors) |
| Production build | `npm run build` | `✓ Compiled successfully in 24.2s`, route table produced |
| Unit suite | `npx vitest run` | **204 files, 2,303 tests passed** (385 s) |
| PostgreSQL integration | `PG_DATABASE_URL=…/maacash_test_phase2 PG_TEST_CONFIRM=DISPOSABLE_TEST_DATABASE npm run test:pg` | **20 files, 100 tests passed** (118 s) on a disposable loopback database |
| Migration status | `PRISMA_CLI_DATABASE_URL=…/maacash_qa npm run db:migrate:status` | 85 migrations found, "Database schema is up to date!" |
| Schema drift | `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema-pg.prisma --config prisma.pg.config.ts --exit-code` | exit 0, "No difference detected." |
| End-to-end (desktop + mobile projects) | `npm run test:e2e` | **142 passed, 0 failed, 0 skipped** (11.6 m), including the `mobile-chromium` project |

The QA application was then rebuilt from the same commit and restarted on
`http://localhost:3102`; `/login` and `/admin/login` return 200, the role
chooser hydrates, and an authenticated session still loads its records.

The destructive PostgreSQL suite refused to run until `PG_DATABASE_URL` and
`PG_TEST_CONFIRM` were supplied and the database name matched `maacash_test*`;
the guard was satisfied by pointing it at a dedicated disposable database, never
at the QA database. No test was skipped, weakened or excluded, no
`--accept-data-loss` was used, and the Prisma AI/safety guards were untouched.

## K. Updated seventeen-capability scorecard

Unchanged from the Phase 2 assessment: **0 GREEN, 14 AMBER, 3 RED — 60/85
criteria (70.6%)**. The addendum in
`docs/audits/maacash-enterprise-5-of-5-scorecard.md` records this assignment's
operational evidence without moving a score, because:

- capability D still has no published owner thresholds (D1, D3, D5 open);
- capability C still has two approval surfaces and owner-gated policy (C3);
- M, N and the business-evidence column remain unaddressed;
- synthetic single-tenant operational runs are not business evidence.

## L. Outstanding items

| Item | Owner / dependency |
| --- | --- |
| D1–D10 threshold values or recorded waivers | Owner decision |
| Single-administrator exception authorisation | Owner decision (stays disabled) |
| External HTTPS QA deployment and its TLS/domain/role configuration | Owner infrastructure authorisation |
| Cross-tenant live verification | Needs a second authorised tenant |
| Transfer dispatch/receipt for `41AA36` (worker sessions) | Worker credentials; not needed for the approval control |
| `/login` role-chooser hydration | Engineering follow-up (build/server mismatch suspicion) |
| Maker sees a non-functional approve affordance on own requests | Usability follow-up (server control correct) |
| Business evidence for every capability | Real-world pilot (authorised) |

## M. Verdict

**CONDITIONALLY COMPLETE.** Every remaining Phase 2 workflow that can be
exercised in the authorised QA environment now has real maker → independent
approver → application evidence with persisted records, correct balances and
attributed audit rows, and the refusal paths hold. What remains is not
engineering: ten owner threshold decisions, external HTTPS infrastructure
authorisation, cross-tenant live testing and business evidence.

**Phase 3 remains blocked.**
