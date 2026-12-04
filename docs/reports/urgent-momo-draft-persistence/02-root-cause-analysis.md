# 02 — Root cause analysis

## What is verified

`saveDailyAccount` (`src/lib/actions/daily-account.actions.ts`) writes opening
cash and float, closing cash and float, commission, debts collected, other
income, airtime, the reconciliation note, derived totals, and itemised expense
rows to `DailyAccount` and `Expense` in one transaction. The update is scoped
by tenant and `status: "draft"`, so a concurrent submit wins.

`getDailyAccountById` returns those stored figures and the worker form maps
them into every field. Six new server round-trip tests passed against the
**unmodified** base commit before any fix was written. That establishes that,
when a server save succeeds, the figures are stored correctly and are readable
again in a fresh request.

## What is likely the reported defect

The same form also runs `useObjectDraft`. That hook keeps an automatic
device-local copy of the form:

- online session: `sessionStorage`, scoped to tenant and user;
- offline unlock: encrypted IndexedDB;
- retention: 7 days (`DRAFT_TTL_MS`);
- `endOfflineSession()` calls `clearSessionDrafts()` on sign-out.

Before this fix the restore rule applied a local draft whenever its timestamp
was not strictly older than the server record. Equal timestamps were treated as
"local wins". A local copy could therefore replace figures already committed to
the database. If that local copy was stale, partial, or written from default
values, the reopened form displayed empty or default cells even though the
database record still held the saved figures.

This matches the reported symptom. It is classified **likely**, not verified:
no production account was available for an authenticated reproduction.

## Contributing historical cause

An earlier report, `MAACASH-DRAFT-PERSISTENCE-LOGIN-AND-LANDING-REDESIGN-REPORT.md`,
records four client faults fixed in PR #25 (commit `ddd655a`): Susu-only offline
scope, unbounded scope lookup, autosave object-identity loop, and a restore that
raced form mount. Drafts saved before that fix may never have had their figures
committed server-side. Their figures were only in browser storage and cannot be
recovered from the database. No data was invented for them.

## Release cause still open

All inspected GitHub deployment statuses for `main - maacash` are `failure`, and
the health endpoint exposes no commit. If the live service is serving an older
build, pre-PR-#25 code may still be active on production. The live static bundle
does not match a local build of `47b42223` (see `01-live-baseline-and-reproduction.md`),
which supports the stale-build hypothesis. This must be resolved by the owner
with Render deploy records before a deployment result is claimed.

## Cause classification

| Cause | Status |
| --- | --- |
| Server save omits figures | Ruled out by tests and code trace |
| Figures stored but display overwritten by device-local draft | Likely |
| Figures only ever saved locally (legacy drafts) | Likely for pre-PR-#25 drafts |
| Background job deletes server drafts | No evidence found |
| Tenant/branch IDOR | No evidence found; access checks are server-side |
| Live build older than reviewed main | Unverified; deploy records report failure |
