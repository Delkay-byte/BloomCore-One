# 08 — Final operational report

Status: **fix implemented locally; release and live QA blocked**.

## Identity

| Item | Value |
| --- | --- |
| Repository | `Delkay-byte/BloomCore-One` |
| Starting SHA | `47b42223b2e4a297d7925dff17175851cadcfbcd` (`main`) |
| Feature branch | `fix/maacash-draft-persistence-durable` |
| Final SHA | `1344d692f2834fe307005aea1c86a83ad386a81b` |
| Live URL | `https://maacash.bloomcoretech.com` |
| Production branch | `main` (`render.yaml`, `autoDeploy: true`) |
| Migration | none |

## Root cause

Saved figures are committed to the database correctly. The empty forms came
from the restore path: a device-local draft could replace the saved server
record, and drafts whose figures were only ever held in browser storage were
unrecoverable after sign-out, tab close or the 7-day local TTL. Equal or older
local drafts were treated as newer. This is the likely cause; it is not a
verified production reproduction because no authorised QA identity was
available.

Exact deploy identity is also unverified: all inspected GitHub deployment
statuses for `main - maacash` are `failure`, and `/api/health` carries no commit
SHA.

## Remediation

- Server record wins ties; a local draft applies only when strictly newer than
  the server record.
- `Save as Draft` returns and displays the committed database timestamp and
  deletes the device-local copy after success.
- No schema change, no migration, no financial-logic change.
- Six new database round-trip tests plus four restore-rule tests and a fresh
  browser-context E2E case.

## Verification

Targeted tests: 11 passed. Typecheck passed. Lint: 0 errors. Build passed.
Draft E2E suite: 7 passed, including resume in a fresh browser context.
Full suite: 2215–2216 of 2220 tests passed; 4–5 unrelated flaky timeout or
cross-tab coordination failures remain. Each failing file passed in isolation,
including on the untouched base commit. The draft-specific tests passed in
every run. CI green is therefore **not claimed**.

Live QA: not performed. Deployment: not performed. Existing genuine drafts:
not assessed; no production database access.

## Outstanding owner actions

1. Confirm the actual live Render deploy and commit SHA.
2. Provide an authorised synthetic QA tenant, branch and agent account.
3. Review and merge the feature PR after CI is green.
4. Deploy through Render and verify commit identity and readiness.
5. Run the nine live QA scenarios on the public origin.
6. Assess genuine drafts for recoverability; report unrecoverable drafts
   honestly and ask the owner or agent to verify any recovered figures.
