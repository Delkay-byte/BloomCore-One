-- Phase 2 FD-8, part 2: remaining nullable-tenant money identities.
--
-- These tables retain a nullable tenant for historical rows. The expression
-- indexes make a tenant-less row unique among tenant-less rows for the same
-- financial identity, while preserving the existing composite unique for
-- tenanted rows. They are additive guards, not a rewrite of history.

CREATE UNIQUE INDEX "MomoTransaction_null_tenant_idempotency_key"
  ON "MomoTransaction" (COALESCE("tenantId", '__null_tenant__'), "idempotencyKey");
CREATE UNIQUE INDEX "MomoTransaction_null_tenant_reference_key"
  ON "MomoTransaction" (COALESCE("tenantId", '__null_tenant__'), "reference");
CREATE UNIQUE INDEX "CollectorRemittance_null_tenant_idempotency_key"
  ON "CollectorRemittance" (COALESCE("tenantId", '__null_tenant__'), "idempotencyKey");
CREATE UNIQUE INDEX "CustomerWithdrawalRequest_null_tenant_reference_key"
  ON "CustomerWithdrawalRequest" (COALESCE("tenantId", '__null_tenant__'), "reference");
CREATE UNIQUE INDEX "DailyCollectorClosing_null_tenant_day_key"
  ON "DailyCollectorClosing" (COALESCE("tenantId", '__null_tenant__'), "collectorId", "closingDate");
CREATE UNIQUE INDEX "OfflineActionRequest_null_tenant_idempotency_key"
  ON "OfflineActionRequest" (COALESCE("tenantId", '__null_tenant__'), "idempotencyKey");
CREATE UNIQUE INDEX "Shift_null_tenant_reference_key"
  ON "Shift" (COALESCE("tenantId", '__null_tenant__'), "reference");
CREATE UNIQUE INDEX "Shift_null_tenant_day_name_key"
  ON "Shift" (COALESCE("tenantId", '__null_tenant__'), "locationId", "businessDate", "name");
CREATE UNIQUE INDEX "ShiftHandover_null_tenant_reference_key"
  ON "ShiftHandover" (COALESCE("tenantId", '__null_tenant__'), "reference");
CREATE UNIQUE INDEX "BranchLiquiditySnapshot_null_tenant_day_key"
  ON "BranchLiquiditySnapshot" (COALESCE("tenantId", '__null_tenant__'), "locationId", "businessDate");