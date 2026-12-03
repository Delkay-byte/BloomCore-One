# 05 — Deployment and migration

Status at time of writing: **not deployed**.

## Pre-deployment record

| Item | Value |
| --- | --- |
| Starting commit | `47b42223b2e4a297d7925dff17175851cadcfbcd` |
| Feature branch | `fix/maacash-draft-persistence-durable` |
| Canonical remote | `https://github.com/Delkay-byte/BloomCore-One.git` |
| Production origin | `https://maacash.bloomcoretech.com` |
| Render service from deploy target | `srv-dbp4j98m7kps739qgie0` |
| Migration | none required |

## Deployment observations

- GitHub deployment records for `main - maacash` at `47b42223` and earlier
  SHAs all show latest status `failure`.
- `GET /api/health/ready` returns HTTP 503 with `{"status":"not_ready"}`.
- The public health endpoint deliberately omits the commit SHA.

These facts make the deployed commit unverifiable from public signals. The
owner must confirm the live Render deploy and its SHA before a release is
claimed.

## Rollback

Code-only change. Rollback is redeploy of the previous Render deploy. No
database rollback is needed because no schema or data was changed.

## Commands required for release (not yet executed)

- `git push -u origin fix/maacash-draft-persistence-durable`
- Owner-reviewed PR into `main`
- Render deploy of the reviewed merge commit
- Post-deploy `GET /api/health`, `GET /api/health/ready`, and authenticated
  draft QA on the public origin
