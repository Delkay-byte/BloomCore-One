# 01 — Live baseline and reproduction

Date: 2026-12-03

## Verified live identity

| Item | Value | Evidence |
| --- | --- | --- |
| Public application | `https://maacash.bloomcoretech.com` | `GET /` 200, MaaCash title and canonical metadata |
| Liveness | `GET /api/health` → `{"status":"ok"}` HTTP 200 | Direct HTTP probe |
| Readiness | `GET /api/health/ready` → `{"status":"not_ready"}` HTTP 503 | Direct HTTP probe; needs investigation separately |
| Retired hosts | `maacash.onrender.com`, `bloomcore-one.onrender.com` → 404 | Direct HTTP probe |
| Canonical repository | `https://github.com/Delkay-byte/BloomCore-One.git` | `git remote -v` in all worktrees |
| `main` HEAD / deployment SHA | `47b42223b2e4a297d7925dff17175851cadcfbcd` | `git ls-remote origin refs/heads/main`, GitHub deployment records |
| Render service from deploy target | `srv-dbp4j98m7kps739qgie0` | GitHub deployment `target_url` |

## Deployment warning

Every GitHub deployment status inspected for `main - maacash`, including the
latest SHA `47b42223`, has latest state `failure`. The public health endpoint
intentionally carries no commit SHA (`src/app/api/health/route.ts`). The exact
commit currently serving agents is therefore **unverified**. This is recorded
as a blocker, not claimed as a successful deployment.

A static chunk comparison strengthens the concern:

| Source | `webpack-*.js` | `platform/login/page-*.js` |
| --- | --- | --- |
| Live public origin | `webpack-9f45a1a02c79456f.js` | `page-d7f3851d08db554a.js` |
| Local build of base `47b42223` | `webpack-7c5ff0f9f3e29d78.js` | `page-c9a9fcbffc30b7d1.js` |
| Local build with this fix | `webpack-7c5ff0f9f3e29d78.js` | `page-9a70d9b3029a5bc1.js` |

The live static bundle does not match the build of the recorded `main` SHA.
The live service is likely serving an older build. Environment-driven content
cannot be fully excluded, so this is strong evidence, not proof. The owner must
confirm from Render's deploy record.

## Reproduction path in code

1. Worker opens `/worker/daily/[id]` for a draft `DailyAccount`.
2. `loadAccount()` calls `getDailyAccountById`, maps every stored figure into
   React state, and sets `account`.
3. `useObjectDraft` then runs with `draftKey = worker-daily:${id}` and
   `serverUpdatedAt = account.updatedAt`.
4. The hook reads a device-local draft from `sessionStorage` (online) or
   encrypted IndexedDB (offline unlock) and may apply it after the server
   values have already been set.
5. `Save as Draft` calls `saveDailyAccount`, which commits figures and expense
   rows to the database in one tenant-scoped transaction.

## Reproduction limits

No authorised production QA tenant, agent credentials, or production database
read access were available. No live authenticated reproduction was performed.
No real business draft was read, changed or submitted during this investigation.
