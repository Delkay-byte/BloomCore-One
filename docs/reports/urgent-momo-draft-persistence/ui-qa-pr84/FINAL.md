# Final visual QA report — PR #84

| Item | Value |
| --- | --- |
| PR | #84 — https://github.com/Delkay-byte/BloomCore-One/pull/84 |
| Reviewed head | `9b251cfb4a0881d28202d99945c4a5c0eeae5673` |
| QA fix branch | `fix/maacash-pr84-visual-qa` |
| QA fix commit | `6bbeb00a5fcaa50b0ea260183835dba752fa183e` |
| PR merged | No |
| Deployed | No |

## Screenshots

All images are in `screenshots/`. Each viewport has a populated full-page
capture, a viewport capture, and an error/focus capture after a refused submit.

- `desktop-1280-*.png` — 1280 × 900
- `mobile-360-*.png` — 360 × 780
- `mobile-390-*.png` — 390 × 844
- `mobile-430-*.png` — 430 × 932
- `metrics.json` — measured overflow, field boxes, button boxes and focus state
- `capture.mjs` — reproducible capture script

## Findings

No clipping, overlap, misalignment or horizontal overflow at any viewport.
`scrollWidth === innerWidth` on all four. Long currency values and 450–500
character explanations wrap without breaking layout. Both explanation fields,
the opening comparison card, Save as Draft and Review and submit are visible
and reachable at every width. No console errors.

One defect found: after a refused submit, the modal's focus restoration left
focus on the trigger button instead of the opening explanation field. Fixed in
`src/app/worker/daily/[id]/page.tsx` by moving focus on the next animation frame
and respecting `prefers-reduced-motion` for the scroll. Regression test added
to `e2e/maacash-draft-persistence.spec.ts`.

## Verification after fix

| Check | Result |
| --- | --- |
| `npm run typecheck` | passed |
| `npm run build` | passed |
| `npx playwright test e2e/maacash-draft-persistence.spec.ts --workers=1` | 9 passed (1.7m) |
| Focus at all four viewports | `#opening-adjustment-reason` |
| Full CI workflow | run `47438495229` — `completed`, `success` |

All eight CI jobs passed: SQLite generate/lint/typecheck/tests/build, secret
scan, mobile browser/offline-shell, PostgreSQL migration/integration, dependency
review, draft persistence/opening-balance browser tests, and CodeQL.

No financial rule, validation rule, authentication, tenant isolation or audit
control was changed. Do not merge or deploy from this QA branch.
