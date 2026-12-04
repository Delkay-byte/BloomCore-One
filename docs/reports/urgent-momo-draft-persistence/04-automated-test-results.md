# 04 — Automated test results

Environment: isolated SQLite test database, synthetic fixtures only.
Commands run from the clean worktree at branch
`fix/maacash-draft-persistence-durable`.

## RED state (before fix)

```
npm test -- tests/draft-restore-rule.test.ts tests/daily-account-draft-durability.test.ts
Test Files  2 failed (2)
Tests       1 failed | 6 passed (7)
```

Failures were the intended ones:
- `Cannot find package '@/lib/draft-restore'` — restore rule did not exist.
- `expected 'undefined' to be 'string'` — `saveDailyAccount` did not return the
  committed timestamp.

The six server persistence assertions passed before the fix. They establish
that saved figures were already stored correctly in the database.

## GREEN state (after fix)

```
npm test -- tests/draft-restore-rule.test.ts tests/daily-account-draft-durability.test.ts
Test Files  2 passed (2)
Tests       11 passed (11)
```

## Other checks

| Command | Result |
| --- | --- |
| `npm run typecheck` | Passed, no output |
| `npm run lint` | 0 errors, 218 warnings (pre-existing unused-variable advisories) |
| `npm run build` | Passed, production build completed |

## Full suite

Two full runs were made on the final code:

```
Test Files  3 failed | 190 passed (193)
Tests       4 failed | 2216 passed (2220)

Test Files  4 failed | 189 passed (193)
Tests       5 failed | 2215 passed (2220)
```

All failures were in unrelated files: `offline-deletion-coordination.test.ts`,
`retention-fixes.test.ts`, `zeli-availability.test.ts`,
`zeli-chat-provider-header.test.ts`, `risk-intelligence-acceptance.test.ts` and
`susu-phase-3.test.ts`. They were 5 s / 10 s timeout and cross-tab coordination
failures. No draft or daily-account test failed in either run.

Isolation checks:

- `tests/zeli-availability.test.ts` — 6 passed.
- `tests/offline-deletion-coordination.test.ts` and
  `tests/zeli-chat-provider-header.test.ts` — passed.
- `tests/retention-fixes.test.ts` — 6 passed on the final code and 6 passed on
  the untouched base commit `47b42223`.

Conclusion: these are pre-existing flaky tests under loaded CPU, not regressions
from this fix. CI cannot be claimed green on the full suite; the draft-specific
gate is green.

## Guarantees covered by the new tests

| # | Guarantee | Test |
| --- | --- | --- |
| 1 | Committed save timestamp returned | `daily-account-draft-durability.test.ts` |
| 2 | Every manual figure and expense row round-trips | same file |
| 3 | Re-save updates one row, no duplicate | same file |
| 4 | Nine-day-old draft still returns exact figures | same file |
| 5 | Draft save creates no financial record and does not submit | same file |
| 6 | Stale save after submit refused | same file |
| 7 | Cross-tenant read and write denied | same file |
| 8 | Equal/older local draft cannot replace server record | `draft-restore-rule.test.ts` |

Playwright coverage: `e2e/maacash-draft-persistence.spec.ts` gains a fresh
browser-context resume test so the form is rebuilt from the database with no
local draft present.

```
node scripts/prepare-e2e.mjs
E2E_BASE_URL=http://localhost:3107 npx playwright test e2e/maacash-draft-persistence.spec.ts --workers=1
7 passed (1.8m)
```

All seven draft scenarios passed, including the new fresh-context case. The
suite was run against the isolated local app on port 3107; port 3100 was already
held by an unrelated project's server. This is local E2E evidence, not live QA.
