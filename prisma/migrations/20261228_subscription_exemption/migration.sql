-- Platform-controlled subscription exemption for the MaaCash internal
-- testing/demonstration account. Additive only; every existing tenant keeps
-- subscriptionExempt = false and continues under normal billing rules.

ALTER TABLE "BusinessTenant"
  ADD COLUMN "subscriptionExempt" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "subscriptionExemptionKind" TEXT,
  ADD COLUMN "subscriptionExemptionReason" TEXT,
  ADD COLUMN "subscriptionExemptionGrantedAt" TIMESTAMP(3),
  ADD COLUMN "subscriptionExemptionGrantedBy" TEXT;

CREATE INDEX "BusinessTenant_subscriptionExempt_idx"
  ON "BusinessTenant"("subscriptionExempt");
