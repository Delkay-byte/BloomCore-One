-- Customer contact on Quick Transactions, immutable history support and the
-- explicit Start Business Day process.
--
-- Additive only. Every new column is nullable or has a safe zero default, so
-- historical transactions and submitted reports keep their exact values.
-- Missing customer numbers on historical rows stay NULL; they are never
-- invented or back-filled.

-- AlterTable
ALTER TABLE "DailyAccount"
    ADD COLUMN "startOfDayConfirmedAt" TIMESTAMP(3),
    ADD COLUMN "startOfDayConfirmedBy" TEXT,
    ADD COLUMN "openingCashPrevious" DECIMAL(65,30),
    ADD COLUMN "openingFloatPrevious" DECIMAL(65,30),
    ADD COLUMN "openingCashDifference" DECIMAL(65,30),
    ADD COLUMN "openingFloatDifference" DECIMAL(65,30),
    ADD COLUMN "openingCashReasonCode" TEXT,
    ADD COLUMN "openingFloatReasonCode" TEXT,
    ADD COLUMN "openingCashReason" TEXT,
    ADD COLUMN "openingFloatReason" TEXT,
    ADD COLUMN "manualCashIn" DECIMAL(65,30) NOT NULL DEFAULT 0,
    ADD COLUMN "manualCashOut" DECIMAL(65,30) NOT NULL DEFAULT 0,
    ADD COLUMN "manualAirtimeSale" DECIMAL(65,30) NOT NULL DEFAULT 0,
    ADD COLUMN "additionalCommission" DECIMAL(65,30) NOT NULL DEFAULT 0,
    ADD COLUMN "legacyOpeningCash" DECIMAL(65,30),
    ADD COLUMN "legacyOpeningMomoFloat" DECIMAL(65,30),
    ADD COLUMN "startOfDaySource" TEXT;

-- AlterTable
ALTER TABLE "MomoTransaction"
    ADD COLUMN "customerPhone" TEXT,
    ADD COLUMN "customerPhoneRaw" TEXT;

-- CreateIndex
CREATE INDEX "MomoTransaction_tenantId_customerPhone_idx" ON "MomoTransaction"("tenantId", "customerPhone");

-- CreateIndex
CREATE INDEX "MomoTransaction_tenantId_workerId_businessDate_idx" ON "MomoTransaction"("tenantId", "workerId", "businessDate");
