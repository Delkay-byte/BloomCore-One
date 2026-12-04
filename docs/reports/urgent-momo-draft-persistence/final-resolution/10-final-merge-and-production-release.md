# 10 — Final merge and production release

Date: 2026-12-04

## Summary of status at time of writing

| Item | Status | Evidence |
| --- | --- | --- |
| Visual QA incorporated into PR #84 | PASS | PR head advanced by fast-forward |
| PR CI on final head | PASS | run `47443185787` |
| PR #84 merged | PASS | merge commit `2c8ad433...` |
| Render automatic deployment | PENDING | GitHub deployment `8299823984` still `in_progress` |
| Deployed commit verified | PENDING | live bundle still reports pre-merge build |
| Production health | PASS (old build) | `/api/health` 200, `/api/health/ready` 200 on repeated probes |
| Audit event verification | NOT OBSERVED | no authorised production activity generated |
| Authorised agent confirmation | PENDING | no agent available in this session |

## Root cause and fix

Drafts were being refused when opening balances differed materially from the
previous close. Figures never reached the database, while the device-local
autosave still reported success. The report moved that rule to submission and
kept incomplete drafts saveable. The earlier server-authoritative draft restore
fix and the visual focus remediation are included.

Visual QA at 1280×900, 360×780, 390×844 and 430×932 found one defect: focus
after a refused submit remained on the dialog trigger. Fixed by moving focus on
the next animation frame and respecting `prefers-reduced-motion`. Screenshots
and metrics are in `docs/reports/urgent-momo-draft-persistence/ui-qa-pr84/`.

## Git and CI

| Item | Value |
| --- | --- |
| Original PR head | `9b251cfb4a0881d28202d99945c4a5c0eeae5673` |
| Visual QA head | `1ae9687d2741c82d088757ab166b5add81890ba4` |
| Ancestry | original head is ancestor of visual head |
| PR #84 final head | `1ae9687d2741c82d088757ab166b5add81890ba4` |
| Previous `main` | `2a1530733f17b847854878e77e112bab12b1ea8b` |
| Merge commit | `2c8ad4333e6aec28ad2989dba03e6567fd64c3ef` |
| Merged at | 2026-12-04T23:11:51Z |
| PR state | MERGED |

CI:
- Manual visual QA run `47438495229`: all eight jobs success.
- PR run `47443185787` on exact final head: all seven jobs success —
  SQLite generate/lint/typecheck/tests/build, PostgreSQL migration and
  integration, mobile browser/offline shell, draft/opening-balance browser
  tests, secret scan, dependency review, CodeQL.
- Merge tree equals the visual QA tree: `491fbe13a6469da45e23553d57b6e384e46e2f13`.

## Deployment

Render service previously verified as `maacash`, `srv-dbnaciff3r2c7382tjgg`,
repository `Delkay-byte/BloomCore-One`, branch `main`, auto-deploy enabled.

GitHub created deployment `8299823984` for the merge commit at
2026-12-04T23:11:54Z. Its target URL identifies Render deploy
`dep-dc9khedg1s2s73dd6jfg`. Latest status observed: `in_progress`.

The Render REST API key available in the workspace returned HTTP 401 on this
release check, so direct Render deploy state could not be read. The GitHub
deployment target still names a retired service ID
`srv-dbp4j98m7kps739qgie0`; this is a stale integration target, not proof of
deployment.

After the merge, the public build ID changed from `yPu02tyG49nuAMFKSChpr` to
`YeqA_kM97pGoy7JRZTXm1`. That is strong evidence that a new build is serving.
Repeated public probes returned `/api/health` 200; `/api/health/ready` returned
503 once at cutover and 200 on subsequent probes. The exact deployed SHA is
still not independently verified: the Render API key returns 401, and the
Render dashboard requires a GitHub sign-in that is not available in this
session. The GitHub deployment status remained `in_progress` at last check,
and its target URL names a retired service ID from a stale integration.

Status: deployment triggered and new build serving; deployed SHA verification
BLOCKED pending authorised Render access.

Rollback reference: previous live deploy `dep-dc906gs9v7es73bb6dfg` at
`2a1530733f17b847854878e77e112bab12b1ea8b`. No database rollback is required;
no migration was part of this release.

## Outstanding

1. Confirm Render deploy `dep-dc9khedg1s2s73dd6jfg` reaches `live` with commit
   `2c8ad4333e6aec28ad2989dba03e6567fd64c3ef`.
2. Confirm live build identity changes from the pre-merge value.
3. Re-probe health and readiness on the new build.
4. Observe audit events naturally; do not generate fake production activity.
5. Coordinate one authorised real MoMo agent to save, resume and submit their
   own genuine report. Record PENDING until the agent confirms.
