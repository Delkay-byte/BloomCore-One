# 05 - Automated test results

Everything below was executed. Nothing here is a plan.

## On the machine that prepared the branch (Windows, Node 22.23.2)

| Command | Result |
|---|---|
| `npx tsc --noEmit` | exit 0, no errors |
| `npx eslint` on the six changed files | 0 errors; 1 warning, pre-existing (`react-hooks/set-state-in-effect` at the daily form's `useEffect`, unchanged) |
| `npx vitest run tests/opening-balance-rule.test.ts` | 5/5 passed |

The SQLite-backed suites cannot run on that machine: `better-sqlite3` has no prebuilt binary for this platform/ABI and there is no MSVC toolchain (`gyp ERR! find VS`). They were therefore run in CI, which is the isolated Linux target the brief allows.

## GitHub Actions - PR #84, run 47401373657, all jobs green

| Job | Result |
|---|---|
| SQLite generate, lint, typecheck, tests and build | **success** - 195 test files, 195 passed |
| PostgreSQL migration rehearsal and integration tests | **success** |
| Mobile browser and offline-shell tests | **success** |
| Draft persistence and opening-balance browser tests | **success** - 8/8 |
| Secret scan (working tree and full history) | **success** |
| CodeQL static analysis | **success** |
| Dependency review and lockfile-aware audit | **success** |

### The eight previously unexecuted server-side tests

They were replaced by a larger suite and all of them ran. `tests/daily-account-opening-explanation.test.ts`: **18 tests passed**. `tests/opening-balance-rule.test.ts`: **5 passed**.

| # | Brief requirement | Covering test |
|---|---|---|
| 1 | save with matching opening | "stores a draft whose opening balance matches the previous close" |
| 2-5 | save with discrepancy, no explanation; stored; retrieved; all figures restored | "stores a draft with a material opening difference and NO explanation" |
| 6-7 | add explanation, save, retrieve, explanation restored | "keeps a partly typed explanation and restores it later" |
| 8 | repeated edits | "accepts repeated edits and keeps the latest figures on one record" |
| 9 | reopen in a later session | "restores the saved figures in a later session (new sign-in)" |
| 10 | failed save keeps the previous draft | "a rejected save does not erase the previous valid draft" |
| 11 | draft creates no financial effect | "saving a draft creates no submission and no financial effects" |
| 12 | unauthorised tenant cannot read/write | "a draft cannot be read or written by another tenant" |
| 13 | submit blocked, clear message | "blocks submission when the difference is unexplained" |
| 14 | inadequate explanation blocked | "blocks submission when the explanation is too short" |
| 15 | valid explanation submits | "submits once the explanation is saved in the opening field" |
| 16 | shortage still enforced independently | "keeps the closing-shortage explanation as an independent rule" |
| 17 | missing previous day handled | "does not invent a previous close when there is none" |
| 18 | correct tenant/branch/date scope | "compares only the same branch on an earlier date" |
| 19 | rejected submission leaves the draft intact | asserted in 13 (status still `draft`, figures unchanged) |
| 20 | no duplicate financial effect on replay | "cannot create a duplicate financial effect through repeated submits" |
| 21-24 | structured refusal events, no money or explanation text | three tests under "Structured events for refusals" |

Two suites that encoded the old behaviour were updated where the rule now applies: `tests/momo-ledger.test.ts` (a draft is stored, the refusal is asserted on submission) and `tests/employee-accountability.test.ts` (the token-replay fixture carries an opening explanation so it still reaches the single-use grant check). No assertion was weakened or skipped.

## Browser tests (Chromium, real UI, isolated E2E database)

`e2e/maacash-draft-persistence.spec.ts`: 8/8 passed, including the new "saves an incomplete day before the explanations are known", which proves:

- Save as Draft is enabled and stores a day with no opening explanation and no closing explanation;
- the figures survive leaving the page and reopening it;
- both explanation fields state which rule each one answers;
- a shortage shows the closing-shortage label and its own refusal, and the figures stay unchanged.

## Production verification script (after the owner merges and deploys)

Not performed. It requires the release and one authorised agent:

1. The agent enters their own figures for the current day.
2. Saves an incomplete day with an unexplained opening difference -> success message with a "Last saved at" time.
3. Leaves the page, signs out, signs in again, reopens the same day -> the figures are present.
4. Enters the explanation in Opening balances -> Save -> Review and submit -> submitted.
5. Nobody else enters or changes their figures; no synthetic amounts are used.

## Not run

- No staging deployment was tested (see `07-staging-readiness-and-limitations.md`).
- No human visual review of the screens; the browser suite asserts the DOM, not the design.
