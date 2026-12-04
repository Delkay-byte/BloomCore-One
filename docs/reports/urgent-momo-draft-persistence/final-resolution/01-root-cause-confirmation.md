# 01 - Root cause confirmation

**Date:** 2026-12-04
**Production baseline:** `2a1530733f17b847854878e77e112bab12b1ea8b` (PR #82 merge commit, confirmed live on Render service `maacash` / `srv-dbnaciff3r2c7382tjgg` as recorded in `03-render-verification-2026-12-04.md`).
**Branch under review:** `fix/maacash-momo-draft-and-reconciliation` (based on exactly that commit; `main` had not advanced).

## The single mechanism behind both symptoms

Ten days of reports described two problems: drafts reopening empty, and a submission refused with "This opening balance differs from the last recorded close. Explain the difference in at least 10 characters."

They are one defect.

1. `saveDailyAccount()` compared the posted opening cash/float against `latestPriorDailyAccount()` (same tenant, same branch, earlier business date, any status) using `openingDifferenceIsMaterial()` (`MATERIAL_OPENING_DIFFERENCE = 1`).
2. When the difference was material and `openingAdjustmentReason` was shorter than ten characters, the action returned `{ success: false }` **before** the database transaction. No row was updated, no expense row was written, no audit row was created.
3. The form wrote its own device-local autosave regardless and displayed "Draft saved successfully", because that message describes the local write.
4. On reopen, `shouldApplyLocalDraft()` prefers the local copy only when it is strictly newer than the server record. After sign-out the local cache is cleared (`clearOfflineAppCache()`), and on a different device it never existed. What came back was the last record that actually reached the database.

So the draft was never lost. It was never written.

## Why the agent could not satisfy the requirement

The form's only field marked "required" was **"Shortage explanation (required)"** in the closing totals card, bound to `reconciliationNote`. The opening-balance rule reads a different column, `openingAdjustmentReason`, in the Opening balances card, whose label carried no required marker and no statement of what it was for.

An agent who read the refusal as "explain the difference", typed the explanation into the marked-required shortage box, and saved again was refused for exactly the same reason. The closing-shortage rule is separately enforced on `submitDailyAccount()`, so the two requirements were never interchangeable.

## Why PR #82 did not fix it

PR #82 (`dfbeae3`, merged as `2a15307`) made draft *restoration* server-authoritative: the committed `updatedAt` is returned to the client and the local draft only wins when strictly newer. That is correct and remains in place. It cannot restore a record that the save path refused to write.

## Scope of the correction

The rule itself is legitimate and is not removed. It moves to the moment the day actually closes:

- **Draft save:** never blocked by the opening-balance explanation; figures and any typed explanation are persisted.
- **Submission:** blocked while a material difference has no usable explanation, with the refusal naming the Opening balances field.

No change to the comparison formula, its threshold, or its tenant/branch/date scope. A missing previous day is never treated as a zero close.
