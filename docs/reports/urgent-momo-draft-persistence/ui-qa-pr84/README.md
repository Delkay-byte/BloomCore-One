# PR #84 — MoMo daily report visual and responsive QA

Branch reviewed: `fix/maacash-momo-draft-and-reconciliation`
Head: `9b251cfb4a0881d28202d99945c4a5c0eeae5673`

## Method

The application was rebuilt from the exact PR head and served from an isolated
synthetic E2E database. Playwright captured real rendered screenshots at four
viewports; the in-app browser was used for interactive inspection of the same
build. No production data or account was used.

| Viewport | Size |
| --- | --- |
| Desktop | 1280 × 900 |
| Mobile | 360 × 780 |
| Mobile | 390 × 844 |
| Mobile | 430 × 932 |

Screenshots are in `screenshots/`:
`{desktop-1280,mobile-360,mobile-390,mobile-430}-{populated,viewport,error-focus}.png`,
plus `metrics.json` and the capture script `capture.mjs`.

## Findings

- No horizontal overflow at any width: `documentElement.scrollWidth` equals
  `innerWidth` on all four viewports.
- Opening comparison card shows previous close, today's opening total and the
  signed difference at every width. Long values (`GH₵999,999.99`,
  `GH₵888,888.88`, `GH₵1,888,888.87`) render without clipping.
- Opening balance difference explanation shows its "(required to submit)"
  marker and inline guidance. Closing shortage explanation has its own label
  and guidance. The two fields are not confused.
- Save as Draft and Review and submit stay reachable at 360–430px, full width,
  with visible focus and no overlap.
- Save and submit error/success text is readable at all widths. No console
  errors were captured.
- Defect found: after a refused submit, the confirmation dialog's focus
  restoration returned focus to the trigger button instead of the opening
  explanation field. Keyboard users were left on the button while the field
  error was elsewhere. Fixed by moving focus on the next animation frame and
  honouring `prefers-reduced-motion` for the scroll. Regression test added.

Final capture after the fix confirms `document.activeElement.id` is
`opening-adjustment-reason` on all four viewports, with the inline error and
"you can still save this draft" hint present and no console errors.

Regression run after the fix:

```
npm run typecheck                                   passed
E2E_BASE_URL=http://localhost:3107 npx playwright test e2e/maacash-draft-persistence.spec.ts --workers=1
9 passed (1.7m)
```

The nine scenarios include the new focus regression. Build passed on the fixed
code. CI was triggered separately; see the final report for its run ID.

No other visual or responsive defect was found.
