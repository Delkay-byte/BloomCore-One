-- Account-scoped test entitlement.
--
-- Additive only: one new table, no existing column, row or financial value is
-- touched. No subscription record is created, changed or marked as paid, and no
-- tenant is exempted. The table records that one named account has been
-- authorised by the owner to exercise subscription-gated features for a bounded
-- period, with the reason and the authorising identity kept for audit.
--
-- Rollback is `DROP TABLE "AccountEntitlement";` — safe because nothing else
-- references it and no business data depends on it.

-- CreateTable
CREATE TABLE "AccountEntitlement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'subscription_exempt',
    "status" TEXT NOT NULL DEFAULT 'active',
    "reason" TEXT NOT NULL,
    "grantedByEmail" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedByEmail" TEXT,
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountEntitlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccountEntitlement_userId_scope_status_idx" ON "AccountEntitlement"("userId", "scope", "status");

-- CreateIndex
CREATE INDEX "AccountEntitlement_tenantId_status_idx" ON "AccountEntitlement"("tenantId", "status");

-- CreateIndex
CREATE INDEX "AccountEntitlement_effectiveTo_idx" ON "AccountEntitlement"("effectiveTo");

-- AddForeignKey
ALTER TABLE "AccountEntitlement" ADD CONSTRAINT "AccountEntitlement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "BusinessTenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountEntitlement" ADD CONSTRAINT "AccountEntitlement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
