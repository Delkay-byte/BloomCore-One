-- Audit retention authority.
--
-- The previous guard trusted a transaction-local setting
-- (`maacash.audit_retention_purge = 'on'`). Any role can set a custom
-- placeholder, so that was not an authorisation boundary: the application
-- role could open its own retention window. This migration replaces the
-- setting with a database role that the application role is not a member of.
--
-- Authority is membership of `maacash_audit_maintenance`. A database owner or
-- superuser remains a member of every role and therefore remains inside the
-- documented threat boundary (FD-6).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'maacash_audit_maintenance') THEN
    CREATE ROLE maacash_audit_maintenance NOLOGIN;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS "AuditRetentionRun" (
    "id" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "cutoffAt" TIMESTAMP(3) NOT NULL,
    "rowsDeleted" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditRetentionRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AuditRetentionRun_createdAt_idx" ON "AuditRetentionRun"("createdAt");

CREATE OR REPLACE FUNCTION maacash_audit_maintenance_member() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT pg_has_role(current_user, 'maacash_audit_maintenance', 'member')
$$;

CREATE OR REPLACE FUNCTION maacash_audit_log_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT maacash_audit_maintenance_member() THEN
    RAISE EXCEPTION 'audit trail is append-only: % on % requires membership of maacash_audit_maintenance', TG_OP, TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN OLD;
END
$$;

CREATE OR REPLACE FUNCTION maacash_audit_log_no_truncate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT maacash_audit_maintenance_member() THEN
    RAISE EXCEPTION 'audit trail is append-only: TRUNCATE on % requires membership of maacash_audit_maintenance', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END
$$;

-- The only sanctioned way to remove audit rows. It refuses any session that
-- is not a member of the maintenance role, it requires an explicit cutoff, it
-- writes an attributable run row in the same transaction and it returns the
-- number of rows removed.
CREATE OR REPLACE FUNCTION maacash_purge_audit_logs(cutoff_at timestamp(3), requested_by text)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  audit_removed integer := 0;
  platform_removed integer := 0;
BEGIN
  IF NOT maacash_audit_maintenance_member() THEN
    RAISE EXCEPTION 'audit purge refused: % is not a member of maacash_audit_maintenance', current_user
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF cutoff_at IS NULL THEN
    RAISE EXCEPTION 'audit purge refused: an explicit cutoff is required';
  END IF;
  IF requested_by IS NULL OR length(btrim(requested_by)) = 0 THEN
    RAISE EXCEPTION 'audit purge refused: the requesting operator must be named';
  END IF;

  DELETE FROM "AuditLog" WHERE "createdAt" < cutoff_at;
  GET DIAGNOSTICS audit_removed = ROW_COUNT;
  DELETE FROM "PlatformAuditLog" WHERE "createdAt" < cutoff_at;
  GET DIAGNOSTICS platform_removed = ROW_COUNT;

  INSERT INTO "AuditRetentionRun" ("id", "requestedBy", "cutoffAt", "rowsDeleted", "note", "createdAt")
  VALUES (md5(random()::text || clock_timestamp()::text), requested_by, cutoff_at, audit_removed + platform_removed, 'maacash_purge_audit_logs', now());

  RETURN audit_removed + platform_removed;
END
$$;

REVOKE ALL ON FUNCTION maacash_purge_audit_logs(timestamp(3), text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION maacash_purge_audit_logs(timestamp(3), text) TO maacash_audit_maintenance;

GRANT DELETE, TRUNCATE ON "AuditLog", "PlatformAuditLog" TO maacash_audit_maintenance;
GRANT SELECT, INSERT ON "AuditRetentionRun" TO maacash_audit_maintenance;
