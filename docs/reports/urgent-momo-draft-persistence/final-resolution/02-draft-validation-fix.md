# 02 - Draft validation fix

## `src/lib/opening-balance.ts` (new)

One place for the rule, so the action and the form cannot drift:

- `OPENING_EXPLANATION_MIN_LENGTH = 10`, `OPENING_EXPLANATION_MAX_LENGTH = 500`
- `isOpeningExplanationMissing(material, reason)`
- `OPENING_EXPLANATION_REFUSAL` - the submission refusal, which names the Opening balances field and says the figures are unchanged
- `DAILY_ACCOUNT_RULES` - stable rule ids recorded on refusal events

## `saveDailyAccount()` - `src/lib/actions/daily-account.actions.ts`

Removed the blocking early return for a material difference without an explanation. Kept:

- `requireTenantWorker()`, tenant scoping, worker ownership, draft-only status
- `readExpenseFormValue()` and `dailyAccountSchema` validation (types, negatives, precision)
- the 500-character cap on the explanation
- the conditional `updateMany` that refuses to overwrite a submitted record
- the in-transaction audit row and the committed `updatedAt` response

Changed:

- `openingAdjustmentReason` now stores whatever the agent has typed when the difference is material, including a partial explanation (previously only a complete one could ever be stored, because the save was refused).
- The save audit row carries `operation`, `outcome`, `reportDate`, `correlationId` and `branchId`, plus `openingExplanationPresent` so the trail shows a draft was stored while the explanation was still outstanding.

Draft saving still creates no submission, no ledger entry, no commission and no transfer: it updates the draft row it already owns.

## `submitDailyAccount()` - same file

Added the opening-balance rule at submission, using the same helpers and the same scope:

- `latestPriorDailyAccount({ tenantId, locationId, businessDate, excludeAccountId })`
- `openingDifferenceIsMaterial()` on the stored opening figures
- `isOpeningExplanationMissing()` on the stored `openingAdjustmentReason`

On failure it returns `OPENING_EXPLANATION_REFUSAL` before the transaction, so the draft, the figures and the expenses are untouched and no financial effect is created. `status: "draft"` in the update predicate keeps repeated submits from producing a second effect.

## Form - `src/app/worker/daily/[id]/page.tsx`

- "Save as Draft" is enabled whenever the form is idle. `handleSave()` no longer inspects the opening rule.
- `handleSubmit()` still checks it first, focuses and scrolls to `#opening-adjustment-reason`, and shows the refusal in the form's error area.
- The Opening balances card now shows the previous close, today's opening and the signed difference, with the material difference highlighted, so the agent can see why the requirement exists.
- The required marker reads *(required to submit)*, and the inline message says the day can still be saved as a draft without it.

## Behaviour matrix

| Situation | Save as Draft | Submit |
|---|---|---|
| Opening matches the previous close | stored | allowed |
| Difference below GH₵1.00 | stored | allowed |
| Material difference, no explanation | **stored** | refused, points at Opening balances |
| Material difference, explanation under 10 characters | **stored** with the partial text | refused |
| Material difference, valid explanation | stored | allowed |
| No previous day at all | stored | allowed (no zero close invented) |
| Closing shortage without a note | stored | refused (separate rule) |
| Negative or malformed figure | refused (data integrity) | refused |
