# 06 — Existing draft recovery

Status: **not assessed on production**.

No authorised access to genuine agent drafts or to the production database was
available. No real draft was read, edited, deleted or submitted.

Expected categories once authorised access is provided:

| Category | Recovery expectation |
| --- | --- |
| Server-saved drafts with complete figures | Figures are in `DailyAccount` and `Expense`; restoration now uses the server record and should display them |
| Partially persisted drafts | Need per-record review; never fill gaps with zero or assumptions |
| Legacy local-only drafts | No server-side figures exist; not recoverable from the database |
| Status unknown | Investigate per record; do not claim recovery |

No historic draft may be marked recovered without reading its persisted values.
The responsible owner or agent must verify recovered figures before any real
submission.
