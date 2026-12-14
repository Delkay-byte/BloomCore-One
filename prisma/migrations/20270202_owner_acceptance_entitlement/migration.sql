-- Permanent, account-specific owner acceptance entitlement.
--
-- Additive to the existing AccountEntitlement table. No subscription, payment,
-- invoice or tenant record is created or changed. The only widened column is
-- effectiveTo, which may now be NULL for the dedicated owner_acceptance scope.
-- Ordinary time-bound grants keep a mandatory 1-365 day term, now enforced by
-- a database CHECK rather than by the operator tool alone.
--
-- Rollback: delete owner_acceptance rows, then
--   DROP INDEX "AccountEntitlement_activeKey_key";
--   ALTER TABLE "AccountEntitlement" DROP CONSTRAINT "AccountEntitlement_scope_term_check";
--   ALTER TABLE "AccountEntitlement" DROP COLUMN "activeKey",
--     DROP COLUMN "grantedByPlatformAdminId", DROP COLUMN "revokedByPlatformAdminId";
--   ALTER TABLE "AccountEntitlement" ALTER COLUMN "effectiveTo" SET NOT NULL;
-- The rollback is only safe while no permanent row exists.

-- AlterTable
ALTER TABLE "AccountEntitlement" ALTER COLUMN "effectiveTo" DROP NOT NULL,
ADD COLUMN     "activeKey" TEXT,
ADD COLUMN     "grantedByPlatformAdminId" TEXT,
ADD COLUMN     "revokedByPlatformAdminId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "AccountEntitlement_activeKey_key" ON "AccountEntitlement"("activeKey");

-- The permanent scope is the only scope allowed to omit an end date. It must
-- carry the exact platform operator who granted it, and a revoked row must keep
-- the revocation identity. Every other grant must have a term between one and
-- 365 days, so a missing or unbounded expiry cannot be stored directly.
ALTER TABLE "AccountEntitlement" ADD CONSTRAINT "AccountEntitlement_scope_term_check" CHECK (
  (
    "scope" = 'owner_acceptance'
    AND (
      (
        "status" = 'active'
        AND "effectiveTo" IS NULL
        AND "activeKey" IS NOT NULL
        AND "grantedByPlatformAdminId" IS NOT NULL
      )
      OR (
        "status" = 'revoked'
        AND "activeKey" IS NULL
        AND "revokedAt" IS NOT NULL
        AND "revokedByPlatformAdminId" IS NOT NULL
      )
    )
  )
  OR (
    "scope" = 'subscription_exempt'
    AND "effectiveTo" IS NOT NULL
    AND "effectiveTo" >= "effectiveFrom" + interval '1 day'
    AND "effectiveTo" <= "effectiveFrom" + interval '365 days'
  )
);
