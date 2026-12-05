-- MoMo daily reporting improvements: management float adjustments and
-- late-entry reconciliation.
--
-- Additive only. No existing financial value is recalculated, no report id or
-- tenant relationship changes, and every new column has a safe default so
-- historical rows keep their exact figures.

-- AlterTable
ALTER TABLE "DailyAccount"
    ADD COLUMN "openingCashAdded" DECIMAL(65,30) NOT NULL DEFAULT 0,
    ADD COLUMN "openingFloatAdded" DECIMAL(65,30) NOT NULL DEFAULT 0,
    ADD COLUMN "openingCashWithdrawn" DECIMAL(65,30) NOT NULL DEFAULT 0,
    ADD COLUMN "openingFloatWithdrawn" DECIMAL(65,30) NOT NULL DEFAULT 0,
    ADD COLUMN "openingAdjustmentReference" TEXT,
    ADD COLUMN "openingFloatAdjustmentNote" TEXT;

-- CreateTable
CREATE TABLE "DailyAccountReconciliationFlag" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "locationId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "affectedAccountId" TEXT NOT NULL,
    "sourceAccountId" TEXT NOT NULL,
    "businessDate" TIMESTAMP(3) NOT NULL,
    "sourceBusinessDate" TIMESTAMP(3) NOT NULL,
    "expectedCash" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "expectedFloat" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "actualCash" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "actualFloat" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "difference" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL DEFAULT 'historical_close_available',
    "status" TEXT NOT NULL DEFAULT 'open',
    "resolutionNote" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyAccountReconciliationFlag_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- Prisma's own name for this unique index is longer than PostgreSQL's 63-byte
-- identifier limit, so the server truncates it. The name below is the exact
-- truncated form Prisma expects; using the untruncated name makes a schema
-- drift check report a rename.
CREATE UNIQUE INDEX "DailyAccountReconciliationFlag_affectedAccountId_sourceAcco_key"
    ON "DailyAccountReconciliationFlag"("affectedAccountId", "sourceAccountId");

-- CreateIndex
CREATE INDEX "DailyAccountReconciliationFlag_tenantId_status_idx"
    ON "DailyAccountReconciliationFlag"("tenantId", "status");

-- CreateIndex
CREATE INDEX "DailyAccountReconciliationFlag_locationId_businessDate_idx"
    ON "DailyAccountReconciliationFlag"("locationId", "businessDate");

-- CreateIndex
CREATE INDEX "DailyAccountReconciliationFlag_affectedAccountId_idx"
    ON "DailyAccountReconciliationFlag"("affectedAccountId");

-- AddForeignKey
-- tenantId is nullable and the relation is optional, so Prisma's referential
-- action for this foreign key is SET NULL on delete (the default for an
-- optional relation). CASCADE here would make the schema drift from
-- prisma/schema-pg.prisma and delete audit history with a tenant.
ALTER TABLE "DailyAccountReconciliationFlag"
    ADD CONSTRAINT "DailyAccountReconciliationFlag_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "BusinessTenant"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
