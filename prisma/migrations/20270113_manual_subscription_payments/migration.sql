-- Manual (offline) subscription payments and tenant-specific entitlement overrides.
-- Additive only: no existing subscription or payment row is altered or deleted.

-- 1. Distinguish provider-confirmed online payments from operator-recorded offline payments.
ALTER TABLE "ZeliSubscription" ADD COLUMN "paymentSource" TEXT NOT NULL DEFAULT 'paystack';

-- 2. A real, auditable offline payment record.
CREATE TABLE "ManualSubscriptionPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "planId" TEXT NOT NULL,
    "billingTerm" TEXT NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'GHS',
    "source" TEXT NOT NULL DEFAULT 'manual',
    "method" TEXT,
    "paymentDateUnknown" BOOLEAN NOT NULL DEFAULT true,
    "paidAt" TIMESTAMP(3),
    "reference" TEXT,
    "referenceUnavailable" BOOLEAN NOT NULL DEFAULT true,
    "evidence" TEXT,
    "note" TEXT,
    "confirmationBasis" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "confirmedById" TEXT NOT NULL,
    "confirmedByEmail" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idempotencyKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'confirmed',
    "reversalReason" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversedByEmail" TEXT,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ManualSubscriptionPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ManualSubscriptionPayment_subscriptionId_key" ON "ManualSubscriptionPayment"("subscriptionId");
CREATE UNIQUE INDEX "ManualSubscriptionPayment_idempotencyKey_key" ON "ManualSubscriptionPayment"("idempotencyKey");
CREATE INDEX "ManualSubscriptionPayment_tenantId_status_idx" ON "ManualSubscriptionPayment"("tenantId", "status");
CREATE INDEX "ManualSubscriptionPayment_planId_idx" ON "ManualSubscriptionPayment"("planId");
CREATE INDEX "ManualSubscriptionPayment_recordedAt_idx" ON "ManualSubscriptionPayment"("recordedAt");

ALTER TABLE "ManualSubscriptionPayment" ADD CONSTRAINT "ManualSubscriptionPayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "BusinessTenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManualSubscriptionPayment" ADD CONSTRAINT "ManualSubscriptionPayment_planId_fkey" FOREIGN KEY ("planId") REFERENCES "ZeliPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ManualSubscriptionPayment" ADD CONSTRAINT "ManualSubscriptionPayment_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "ZeliSubscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Time-bound, tenant-specific entitlement granted by the platform owner.
CREATE TABLE "SubscriptionEntitlementOverride" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "baseLimit" INTEGER NOT NULL,
    "grantedLimit" INTEGER NOT NULL,
    "scope" TEXT,
    "reason" TEXT NOT NULL,
    "basis" TEXT NOT NULL,
    "approvedById" TEXT NOT NULL,
    "approvedByEmail" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "revokedAt" TIMESTAMP(3),
    "revokedByEmail" TEXT,
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SubscriptionEntitlementOverride_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SubscriptionEntitlementOverride_subscriptionId_feature_key" ON "SubscriptionEntitlementOverride"("subscriptionId", "feature");
CREATE INDEX "SubscriptionEntitlementOverride_tenantId_feature_status_idx" ON "SubscriptionEntitlementOverride"("tenantId", "feature", "status");
CREATE INDEX "SubscriptionEntitlementOverride_effectiveTo_idx" ON "SubscriptionEntitlementOverride"("effectiveTo");

ALTER TABLE "SubscriptionEntitlementOverride" ADD CONSTRAINT "SubscriptionEntitlementOverride_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "BusinessTenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubscriptionEntitlementOverride" ADD CONSTRAINT "SubscriptionEntitlementOverride_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "ZeliSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
