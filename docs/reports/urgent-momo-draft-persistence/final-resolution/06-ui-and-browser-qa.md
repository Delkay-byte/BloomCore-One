# 06 - UI and browser QA

## What was verified, and how

`e2e/maacash-draft-persistence.spec.ts` runs against the real UI in Chromium on an isolated E2E database (CI job "Draft persistence and opening-balance browser tests"). 8/8 passed on run 47401373657, including the new scenario.

| Brief item | Status |
|---|---|
| 25 - the two explanation fields are visually distinguishable | covered: both labels and both "not the other rule" hints are asserted on the loaded form |
| 26 - field-level error messages | covered for the closing-shortage rule (its own label and its own message in the review dialog, figures unchanged); the opening-balance refusal is asserted in the server suite and rendered beside the field |
| 27 - Save as Draft available when incomplete | covered: the button is asserted enabled, and an incomplete day is saved successfully |
| 28 - saved values survive navigating away and reopening | covered: dashboard -> reopen -> all figures asserted |
| 29 - mobile layout | the spec does **not** run in the mobile project; `mobile-browser` CI covers the phone-shell specs only |
| 30 - clipped text, overlaps, broken labels | **not verified visually** |

## Honest limits

- I did not look at the rendered pages. The assertions are on the DOM: labels present, values restored, buttons enabled, refusal text visible. Nothing here is a claim about visual polish.
- The opening-balance banner only renders when the server has an earlier close to compare against. The seeded E2E day has no earlier close for that branch, so the browser test deliberately does not assert that banner; the material and non-material cases are covered exhaustively in `tests/daily-account-opening-explanation.test.ts` and `tests/opening-balance-rule.test.ts`.
- Mobile widths for this screen were not exercised. The form keeps its existing responsive grid, and the change adds a definition list inside the Opening balances card, but that is reasoning, not a measurement.

## What a human should look at before release

1. The Opening balances card at phone width: the previous close / today's opening / difference block should not crowd the inputs.
2. The amber "(required to submit)" marker and the amber inline message against the white card.
3. The two hint paragraphs, to confirm they read clearly to an agent who is not technical.
4. The review dialog with a shortage outstanding.
