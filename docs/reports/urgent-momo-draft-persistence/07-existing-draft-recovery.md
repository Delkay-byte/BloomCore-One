# 07 — Existing draft recovery

Status: **not assessed on production**.

No production database credentials and no authorised business access were
available. No genuine agent draft was read, modified, deleted or submitted.

## What the code shows

- Drafts saved successfully by `saveDailyAccount` keep their figures in
  `DailyAccount` and `Expense`. Those figures are recoverable once restoration
  uses the server record as the source of truth.
- Drafts whose figures were only ever held in browser storage
  (`sessionStorage`, IndexedDB) are not recoverable from the database. This
  applies in particular to drafts saved before PR #25 and to drafts whose
  server save failed while the device-local autosave appeared to succeed.
- No repair migration was written. Inventing amounts, substituting zero, or
  reconstructing financial records from assumptions was not done.

## Owner action required

Provide authorised read access to the affected tenant's draft records. For each
draft, compare stored figure columns and `Expense` rows with the agent's
recollection. Report recovered drafts and unrecoverable drafts separately.
Ask the owner or agent to verify recovered figures before any real submission.
Do not mark any draft recovered without reading its persisted values.
