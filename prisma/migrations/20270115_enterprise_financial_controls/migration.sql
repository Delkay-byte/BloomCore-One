-- Phase 1 enterprise financial controls.
--
-- Additive except for three unique-constraint swaps that are required for
-- tenant isolation: a business reference is unique inside its own tenant, not
-- across the platform. The old platform-wide indexes made one business's
-- reference block another business's legitimate use of the same string.
--
-- Generated from `prisma migrate diff` against the previous migration state,
-- then extended with the append-only audit guard.

-- ---------------------------------------------------------------------------
-- 1. Tenant-scoped financial identifiers
-- ---------------------------------------------------------------------------
-- Cross-tenant duplicates cannot exist yet (the old indexes were global), so
-- these drops cannot fail on data. IF EXISTS keeps databases created by
-- `prisma db push` migratable.
DROP INDEX IF EXISTS "Contribution_referenceId_key";
DROP INDEX IF EXISTS "Withdrawal_referenceId_key";
DROP INDEX IF EXISTS "OfflineTransaction_idempotencyKey_key";

CREATE UNIQUE INDEX "Contribution_tenantId_referenceId_key" ON "Contribution"("tenantId", "referenceId");
CREATE UNIQUE INDEX "Withdrawal_tenantId_referenceId_key" ON "Withdrawal"("tenantId", "referenceId");
CREATE UNIQUE INDEX "OfflineTransaction_tenantId_idempotencyKey_key" ON "OfflineTransaction"("tenantId", "idempotencyKey");

-- ---------------------------------------------------------------------------
-- 2. Approvals bound to the exact operation they authorised
-- ---------------------------------------------------------------------------
ALTER TABLE "FinancialApproval"
  ADD COLUMN IF NOT EXISTS "scopeBranchId" TEXT,
  ADD COLUMN IF NOT EXISTS "payloadHash" TEXT,
  ADD COLUMN IF NOT EXISTS "payloadSnapshot" TEXT,
  ADD COLUMN IF NOT EXISTS "policyVersionIds" TEXT,
  ADD COLUMN IF NOT EXISTS "requestKey" TEXT,
  ADD COLUMN IF NOT EXISTS "exceptionReason" TEXT,
  ADD COLUMN IF NOT EXISTS "consumedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "FinancialApproval_tenantId_requestKey_idx"
  ON "FinancialApproval"("tenantId", "requestKey");

COMMENT ON COLUMN "FinancialApproval"."payloadHash" IS
  'SHA-256 of the canonical operation payload. A changed payload cannot consume the approval.';
COMMENT ON COLUMN "FinancialApproval"."payloadSnapshot" IS
  'Canonical JSON of the approved values when they cannot be rebuilt from live data.';
COMMENT ON COLUMN "FinancialApproval"."consumedAt" IS
  'Set exactly once, by the conditional claim that posts the operation.';

-- ---------------------------------------------------------------------------
-- 3. Withdrawal posting evidence
-- ---------------------------------------------------------------------------
ALTER TABLE "Withdrawal"
  ADD COLUMN IF NOT EXISTS "payloadFingerprint" TEXT,
  ADD COLUMN IF NOT EXISTS "policyVersionIds" TEXT,
  ADD COLUMN IF NOT EXISTS "approvalId" TEXT;

COMMENT ON COLUMN "Withdrawal"."payloadFingerprint" IS
  'SHA-256 of the posting payload. An identical retry returns this row; a different amount under the same key is rejected.';

-- ---------------------------------------------------------------------------
-- 4. Versioned financial control policy
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "FinancialControlPolicy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "scopeType" TEXT NOT NULL DEFAULT 'tenant',
    "scopeId" TEXT,
    "scopeKey" TEXT NOT NULL,
    "riskCategory" TEXT NOT NULL DEFAULT 'routine',
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'active',
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "minAmountPesewa" INTEGER,
    "maxAmountPesewa" INTEGER,
    "dailyCumulativeLimitPesewa" INTEGER,
    "requiredApprovals" INTEGER NOT NULL DEFAULT 0,
    "requireStepUp" BOOLEAN NOT NULL DEFAULT false,
    "allowSingleAdministratorException" BOOLEAN NOT NULL DEFAULT false,
    "changeReason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FinancialControlPolicy_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "FinancialControlPolicy_tenantId_operation_scopeKey_version_key"
  ON "FinancialControlPolicy"("tenantId", "operation", "scopeKey", "version");
CREATE INDEX IF NOT EXISTS "FinancialControlPolicy_tenantId_operation_status_effectiveF_idx"
  ON "FinancialControlPolicy"("tenantId", "operation", "status", "effectiveFrom");
CREATE INDEX IF NOT EXISTS "FinancialControlPolicy_tenantId_scopeType_scopeId_idx"
  ON "FinancialControlPolicy"("tenantId", "scopeType", "scopeId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'FinancialControlPolicy_tenantId_fkey'
  ) THEN
    ALTER TABLE "FinancialControlPolicy"
      ADD CONSTRAINT "FinancialControlPolicy_tenantId_fkey"
      FOREIGN KEY ("tenantId") REFERENCES "BusinessTenant"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

COMMENT ON TABLE "FinancialControlPolicy" IS
  'Effective-dated, versioned financial thresholds. Never rewritten in place; a change inserts a new version and supersedes the old one.';
COMMENT ON COLUMN "FinancialControlPolicy"."requiredApprovals" IS
  'Independent administrators required beyond the requester. This release supports 0 or 1.';
COMMENT ON COLUMN "FinancialControlPolicy"."allowSingleAdministratorException" IS
  'Break-glass: one administrator posts alone with a reason, fresh authentication, audit evidence and owner notification. Never recorded as two-person approval.';

-- ---------------------------------------------------------------------------
-- 5. Append-only financial audit trail (database-level)
-- ---------------------------------------------------------------------------
-- Threat model, stated plainly: this defends against application defects, a
-- compromised application role and accidental operator commands. It cannot and
-- does not defend against a database superuser, who can always disable or drop
-- the trigger. Retention purge is the single sanctioned escape hatch and must
-- be requested per transaction with SET LOCAL, so it cannot leak between
-- pooled connections.
CREATE OR REPLACE FUNCTION maacash_audit_log_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'audit trail is append-only: UPDATE on % is not permitted', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF current_setting('maacash.audit_retention_purge', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'audit trail is append-only: DELETE on % requires maacash.audit_retention_purge=on', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION maacash_audit_log_no_truncate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('maacash.audit_retention_purge', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'audit trail is append-only: TRUNCATE on % requires maacash.audit_retention_purge=on', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "AuditLog_append_only" ON "AuditLog";
CREATE TRIGGER "AuditLog_append_only"
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION maacash_audit_log_guard();

DROP TRIGGER IF EXISTS "AuditLog_no_truncate" ON "AuditLog";
CREATE TRIGGER "AuditLog_no_truncate"
  BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION maacash_audit_log_no_truncate();

-- Platform audit rows carry platform-level financial decisions, so they get
-- the same protection.
DROP TRIGGER IF EXISTS "PlatformAuditLog_append_only" ON "PlatformAuditLog";
CREATE TRIGGER "PlatformAuditLog_append_only"
  BEFORE UPDATE OR DELETE ON "PlatformAuditLog"
  FOR EACH ROW EXECUTE FUNCTION maacash_audit_log_guard();

DROP TRIGGER IF EXISTS "PlatformAuditLog_no_truncate" ON "PlatformAuditLog";
CREATE TRIGGER "PlatformAuditLog_no_truncate"
  BEFORE TRUNCATE ON "PlatformAuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION maacash_audit_log_no_truncate();
