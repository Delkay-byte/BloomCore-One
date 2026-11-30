-- Phase 2: complete financial control coverage.
--
-- 1. Commission reversals become a first-class, maker-checked operation.
-- 2. Branch balance declarations are proposed and independently approved
--    instead of overwriting the declared position directly.
-- 3. Reconciliation adjustments carry the approval and application identity
--    that the unified control engine needs.
-- 4. Nullable tenant identities can no longer escape uniqueness in
--    PostgreSQL: a tenant-less row is unique among tenant-less rows for the
--    same financial identity (FD-8). Nullability is retained for historical
--    rows; the guard is an expression index because Prisma cannot model
--    partial indexes without drift.

-- Commission reversal ledger effect. The original row is never edited.
ALTER TABLE "Commission" ADD COLUMN "branchId" TEXT;
ALTER TABLE "Commission" ADD COLUMN "reversedAt" TIMESTAMP(3);
ALTER TABLE "Commission" ADD COLUMN "reversedById" TEXT;
ALTER TABLE "Commission" ADD COLUMN "reversalReason" TEXT;
ALTER TABLE "Commission" ADD COLUMN "reversalOfId" TEXT;
CREATE UNIQUE INDEX "Commission_reversalOfId_key" ON "Commission"("reversalOfId");
CREATE INDEX "Commission_tenantId_branchId_idx" ON "Commission"("tenantId", "branchId");
CREATE INDEX "Commission_tenantId_reversedAt_idx" ON "Commission"("tenantId", "reversedAt");

CREATE TABLE "CommissionReversal" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "commissionId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "branchId" TEXT,
    "amountPesewa" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requestedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvalId" TEXT,
    "payloadHash" TEXT NOT NULL,
    "policyVersionIds" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CommissionReversal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CommissionReversal_commissionId_key" ON "CommissionReversal"("commissionId");
CREATE UNIQUE INDEX "CommissionReversal_approvalId_key" ON "CommissionReversal"("approvalId");
CREATE INDEX "CommissionReversal_tenantId_status_createdAt_idx" ON "CommissionReversal"("tenantId", "status", "createdAt");
CREATE INDEX "CommissionReversal_tenantId_branchId_idx" ON "CommissionReversal"("tenantId", "branchId");
CREATE INDEX "CommissionReversal_tenantId_accountId_idx" ON "CommissionReversal"("tenantId", "accountId");
ALTER TABLE "CommissionReversal" ADD CONSTRAINT "CommissionReversal_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "BusinessTenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CommissionReversal" ADD CONSTRAINT "CommissionReversal_commissionId_fkey" FOREIGN KEY ("commissionId") REFERENCES "Commission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BranchBalanceDeclaration" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "locationId" TEXT NOT NULL,
    "assetType" TEXT NOT NULL,
    "declaredPesewa" INTEGER NOT NULL,
    "expectedPesewa" INTEGER,
    "variancePesewa" INTEGER,
    "reason" TEXT NOT NULL,
    "evidenceRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requestedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvalId" TEXT,
    "payloadHash" TEXT NOT NULL,
    "policyVersionIds" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BranchBalanceDeclaration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BranchBalanceDeclaration_approvalId_key" ON "BranchBalanceDeclaration"("approvalId");
CREATE INDEX "BranchBalanceDeclaration_tenantId_status_createdAt_idx" ON "BranchBalanceDeclaration"("tenantId", "status", "createdAt");
CREATE INDEX "BranchBalanceDeclaration_tenantId_locationId_assetType_idx" ON "BranchBalanceDeclaration"("tenantId", "locationId", "assetType");
ALTER TABLE "BranchBalanceDeclaration" ADD CONSTRAINT "BranchBalanceDeclaration_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "BusinessTenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BranchBalanceDeclaration" ADD CONSTRAINT "BranchBalanceDeclaration_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Reconciliation adjustment approval/application identity.
ALTER TABLE "ReconciliationAdjustment" ADD COLUMN "branchId" TEXT;
ALTER TABLE "ReconciliationAdjustment" ADD COLUMN "approvalId" TEXT;
ALTER TABLE "ReconciliationAdjustment" ADD COLUMN "policyVersionIds" TEXT;
ALTER TABLE "ReconciliationAdjustment" ADD COLUMN "payloadHash" TEXT;
ALTER TABLE "ReconciliationAdjustment" ADD COLUMN "appliedById" TEXT;
ALTER TABLE "ReconciliationAdjustment" ADD COLUMN "appliedAt" TIMESTAMP(3);
ALTER TABLE "ReconciliationAdjustment" ADD COLUMN "financialReferenceType" TEXT;
ALTER TABLE "ReconciliationAdjustment" ADD COLUMN "financialReferenceId" TEXT;
CREATE UNIQUE INDEX "ReconciliationAdjustment_approvalId_key" ON "ReconciliationAdjustment"("approvalId");
CREATE INDEX "ReconciliationAdjustment_tenantId_branchId_status_idx" ON "ReconciliationAdjustment"("tenantId", "branchId", "status");

-- FD-8: a tenant-less financial identity is unique among tenant-less rows.
-- COALESCE keeps the existing (tenantId, identity) uniqueness for tenanted
-- rows and closes the PostgreSQL 'NULLs are distinct' escape for legacy rows.
CREATE UNIQUE INDEX "Contribution_null_tenant_reference_key"
  ON "Contribution" (COALESCE("tenantId", '__null_tenant__'), "referenceId");
CREATE UNIQUE INDEX "Withdrawal_null_tenant_reference_key"
  ON "Withdrawal" (COALESCE("tenantId", '__null_tenant__'), "referenceId");
CREATE UNIQUE INDEX "OfflineTransaction_null_tenant_idempotency_key"
  ON "OfflineTransaction" (COALESCE("tenantId", '__null_tenant__'), "idempotencyKey");
CREATE UNIQUE INDEX "BranchTransfer_null_tenant_idempotency_key"
  ON "BranchTransfer" (COALESCE("tenantId", '__null_tenant__'), "idempotencyKey");
CREATE UNIQUE INDEX "BranchTransfer_null_tenant_reference_key"
  ON "BranchTransfer" (COALESCE("tenantId", '__null_tenant__'), "reference");
CREATE UNIQUE INDEX "BranchAssetBalance_null_tenant_position_key"
  ON "BranchAssetBalance" (COALESCE("tenantId", '__null_tenant__'), "locationId", "assetType");
