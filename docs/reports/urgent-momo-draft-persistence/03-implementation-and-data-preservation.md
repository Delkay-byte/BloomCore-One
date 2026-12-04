# 03 — Implementation and data preservation

Branch: `fix/maacash-draft-persistence-durable`
Base: `47b42223b2e4a297d7925dff17175851cadcfbcd` (`main` deployment SHA)

## Exact changes

1. `src/lib/draft-restore.ts` (new)
   - Pure rule `shouldApplyLocalDraft(serverUpdatedAt, draftUpdatedAt)`.
   - A local draft applies only when no server record exists, or when its
     timestamp is strictly newer than the server record. Equal timestamps are a
     conflict and the saved server value wins.

2. `src/hooks/useObjectDraft.ts`
   - Uses the shared rule instead of ad-hoc timestamp comparison.
   - A tie can no longer let a device copy replace a saved database record.

3. `src/lib/actions/daily-account.actions.ts`
   - `saveDailyAccount` returns the committed `updatedAt` from the database.
   - No schema change, no migration, no change to reconciliation or commission.

4. `src/app/worker/daily/[id]/page.tsx`
   - On successful server save, records and displays the committed timestamp
     and deletes the device-local draft.
   - Existing success message and E2E selectors are preserved; no client-side
     "saved" state is claimed before the transaction commits.
   - Submit path uses the same committed timestamp.

5. Tests
   - `tests/draft-restore-rule.test.ts` (new)
   - `tests/daily-account-draft-durability.test.ts` (new)

## Data preservation

- No migration. No destructive SQL. No reset or reseed.
- Existing `DailyAccount` and `Expense` rows untouched by diagnosis or fix.
- No financial field, commission rule, balance rule, or submission state
  transition changed.
- Existing device drafts are not deleted by deployment. A draft is removed
  only when the agent explicitly saves it to the server or discards it.

## Invariants kept

- `Save as Draft` writes figures and keeps `status = "draft"`.
- `Submit` alone changes status and applies financial effects.
- Tenant, branch and worker checks remain server-side.
- Money stays in decimal fields; no float conversion or rounding was added.
