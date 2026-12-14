# 08 — Final release report

| Item | Value |
| --- | --- |
| PR | #82, https://github.com/Delkay-byte/BloomCore-One/pull/82 |
| Reviewed head SHA | `a6bd066e3cb9ae834ac01ad996d8b41bc77a744b` |
| Implementation SHA | `dfbeae3250fb8ed30404f8466d8468f99dd0b90a` |
| CI | run `47229175653`, all six jobs success |
| Merge commit | `2a1530733f17b847854878e77e112bab12b1ea8b` |
| Render service | `maacash`, `srv-dbnaciff3r2c7382tjgg`, branch `main`, auto-deploy on |
| Previous deployed SHA | `47b42223b2e4a297d7925dff17175851cadcfbcd` |
| New deploy | `dep-dc906gs9v7es73bb6dfg`, commit `2a1530733f17b847854878e77e112bab12b1ea8b`, status `live` finished 2026-12-04T00:06:40Z |
| Post-deploy health | `/api/health` 200; `/api/health/ready` 503 at cutover then 200 on eight consecutive probes |
| Migration | none |
| Live URL | `https://maacash.bloomcoretech.com` |

## Cause

Saved figures were committed to the database, but a device-local draft could
replace them on reopen. Local drafts are cleared on sign-out and expire after
seven days. Equal timestamps made the browser copy win. Older drafts that were
never committed server-side cannot be recovered.

## Fix

The saved server record wins timestamp ties. A local draft applies only when
strictly newer, so it can restore genuine unsaved work. A successful server save
returns its committed `updatedAt` and removes the browser-local copy. The form
stays populated. No financial or commission logic changed.

## Verification

CI passed all jobs. Local targeted tests, draft E2E, typecheck, build and lint
passed. Full-suite results are in the primary evidence directory.

## Not complete

Live QA is not performed: no authorised synthetic production QA account was
available. Existing genuine drafts were not assessed: no authorised production
data access was available. Readiness is intermittently 503 during database
cold starts and 200 once warm; the endpoint is truthful and unchanged.

No live QA, deployed-resume or draft-recovery result is claimed.
