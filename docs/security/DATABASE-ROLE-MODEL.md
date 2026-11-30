# Database role model for the audit trail

**Scope:** PostgreSQL production shape. SQLite test and local databases have no
roles and no triggers; the append-only guarantee there is only the application
write path, which is why every audit-security claim in this repository is
proved against PostgreSQL (`npm run test:pg`).

**Status:** implemented by migration
`20270116_audit_retention_authority`, verified by
`tests/pg-audit-append-only.test.ts`.

## Why this document exists

The first Phase 1 build enforced append-only against a transaction-local setting:

```sql
IF current_setting('maacash.audit_retention_purge', true) = 'on' THEN RETURN OLD; END IF;
```

Any role may create a custom two-part setting, so the application role could open
its own retention window and delete or truncate the financial audit trail. The
independent re-audit treated that as a blocking finding (Finding B). Authority is
now a database role, and the setting has no effect.

## Roles

| Role | Purpose | Attributes |
| --- | --- | --- |
| Application role (`DATABASE_URL`) | Normal reads and writes for the app | `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT` |
| `maacash_audit_maintenance` | The only role allowed to delete or truncate audit rows | `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE` |
| Migration/owner role (`DIRECT_URL` for `prisma migrate deploy`) | Creates tables, triggers, functions and grants | Owns the schema; not used by the running app |
| Database superuser | Break-glass administration | Outside the threat model - see below |

The application role is **not** a member of `maacash_audit_maintenance`. A
maintenance job (retention, test teardown) connects as a role that is a member, or
runs `SET ROLE maacash_audit_maintenance` from a role that holds it.

## What the database enforces

Two trigger functions on `AuditLog` and `PlatformAuditLog`:

```sql
maacash_audit_log_guard()      -- BEFORE UPDATE OR DELETE
maacash_audit_log_no_truncate() -- BEFORE TRUNCATE
```

Both refuse unless `pg_has_role(current_user, 'maacash_audit_maintenance', 'member')`.
Refusals raise `insufficient_privilege` with a message that names the operation,
the table and the required role, so an operator sees why.

Deletion has exactly one sanctioned route:

```sql
SELECT maacash_purge_audit_logs(cutoff_at timestamp(3), requested_by text);
```

It refuses a session that is not a member of the maintenance role, refuses a
missing cutoff and refuses an unnamed operator. It deletes rows older than the
cutoff from both audit tables and inserts one `AuditRetentionRun` row naming the
operator, the cutoff and the number of rows removed, in the same transaction.

## Required grants

```sql
-- Application role: append and read, never rewrite or remove.
GRANT USAGE ON SCHEMA public TO <app_role>;
GRANT SELECT, INSERT ON "AuditLog", "PlatformAuditLog" TO <app_role>;
-- No UPDATE, DELETE or TRUNCATE.

-- Maintenance role: may remove rows, but only through the routine and only
-- while a member of the role is the current user.
GRANT DELETE, TRUNCATE ON "AuditLog", "PlatformAuditLog" TO maacash_audit_maintenance;
GRANT SELECT, INSERT ON "AuditRetentionRun" TO maacash_audit_maintenance;
GRANT EXECUTE ON FUNCTION maacash_purge_audit_logs(timestamp(3), text) TO maacash_audit_maintenance;
REVOKE ALL ON FUNCTION maacash_purge_audit_logs(timestamp(3), text) FROM PUBLIC;
```

## Ownership is part of the boundary

Triggers fire for the table owner, so the owner cannot rewrite audit rows through
`UPDATE`, `DELETE` or `TRUNCATE` either. But a table owner can run
`ALTER TABLE ... DISABLE TRIGGER`, and the owner of a function can replace it.
Therefore:

1. The running application role must **not** own `AuditLog`, `PlatformAuditLog`,
   the trigger functions, or the retention function. Migrations run as the owner;
   the application connects as a different role.
2. The application role must not have `CREATEROLE`, and must not be granted
   `maacash_audit_maintenance`.
3. Grants are re-checked after every migration. `prisma migrate deploy` does not
   revoke a privilege that an operator granted earlier.

Verification query, run as the application role:

```sql
SELECT current_user,
       pg_has_role(current_user, 'maacash_audit_maintenance', 'member') AS is_maintenance,
       has_table_privilege(current_user, '"AuditLog"', 'UPDATE') AS may_update,
       has_table_privilege(current_user, '"AuditLog"', 'DELETE') AS may_delete,
       has_table_privilege(current_user, '"AuditLog"', 'TRUNCATE') AS may_truncate;
```

Expected: `is_maintenance = false`, `may_update = false`, `may_delete = false`,
`may_truncate = false`. The automated test proves the stronger claim: even when
the role *does* hold `UPDATE`, `DELETE` and `TRUNCATE`, the triggers refuse.

## Superuser boundary (known and documented)

A database superuser - and, in PostgreSQL, a role that owns the audit tables -
can disable the triggers, replace the functions or delete rows with triggers
disabled. No in-database design can stop that, because the superuser is the
authority that would enforce it. The boundary is therefore:

- **In scope:** application defects, a compromised application role, a leaked
  `DATABASE_URL`, operator error, and a session that sets arbitrary settings.
  All of these are refused and produce an attributable failure.
- **Out of scope:** a database superuser. Controls for that actor are operational:
  restricted credential custody, provider audit logs, and alerts on
  `ALTER TABLE ... DISABLE TRIGGER` and on `DELETE FROM "AuditLog"` outside
  `maacash_purge_audit_logs`.

Nothing in this document claims protection against a superuser, and no capability
in the scorecard is marked compliant on that basis.

## Verification performed

`tests/pg-audit-append-only.test.ts` connects as the database owner (a superuser,
because the disposable test database has one), creates `maacash_app_test` as a
`NOSUPERUSER` role, grants it `SELECT, INSERT, UPDATE, DELETE, TRUNCATE` on both
audit tables on purpose, and then runs every adversarial attempt inside
`SET LOCAL ROLE maacash_app_test`:

| Attempt | Expected |
| --- | --- |
| `UPDATE "AuditLog"` | refused, row unchanged |
| `DELETE FROM "AuditLog"` | refused, row present |
| `TRUNCATE "AuditLog"` | refused, row present |
| `SET LOCAL maacash.audit_retention_purge='on'` then `DELETE` | refused - the setting is not authority |
| `SET LOCAL maacash.audit_retention_purge='on'` then `TRUNCATE` | refused |
| Same three attempts on `PlatformAuditLog` | refused |
| Prisma `auditLog.update` / `delete` as the app role | refused |
| `maacash_purge_audit_logs(...)` as the app role | permission denied |
| `maacash_purge_audit_logs(...)` as a member | deletes, returns the count, writes the run row |
| A later request on the same pooled connection | not a member; authority did not leak |
