# 07 — Monitoring and rollback

## Monitoring

After the new deploy is live, monitor without logging financial values:

- `readiness_probe_failed` server-log entries and `/api/health/ready` status.
- Daily-account server exceptions.
- Failed or repeated draft saves.
- Stale local-draft conflicts reported by the restore rule.
- Duplicate daily accounts or expense rows.
- Duplicate submissions.

The server action already audits `daily_account.updated` and conditional draft
updates. No new telemetry was added because no financial value should enter
logs.

## Rollback

The fix has no database migration. Rollback is application-only:

1. Confirm the previous live deploy `dep-dc7fcpijnfac739uqli0` at `47b42223`
   is still available for redeployment.
2. Redeploy that build in Render; do not restore a database backup.
3. Verify health, readiness and draft resumption after rollback.

Rollback would not delete or rewrite draft records. Existing drafts remain
compatible with both builds because no schema changed.

Trigger conditions: saved figures disappearing again, submission failures,
duplicate financial records, or any financial inconsistency.
