-- Platform Super Admin password recovery.
--
-- ADDITIVE ONLY. One new table and its indexes/foreign key. No existing
-- table, column, index or row is dropped, renamed, retyped or rewritten.
-- Existing PlatformSuperAdmin password hashes, MFA secrets, recovery codes and
-- session history are untouched. Only a SHA-256 hash of a recovery token is
-- stored; the raw token exists only in the delivered email.

CREATE TABLE "PlatformPasswordResetToken" (
    "id" TEXT NOT NULL,
    "platformAdminId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformPasswordResetToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlatformPasswordResetToken_tokenHash_key" ON "PlatformPasswordResetToken"("tokenHash");
CREATE INDEX "PlatformPasswordResetToken_platformAdminId_idx" ON "PlatformPasswordResetToken"("platformAdminId");
CREATE INDEX "PlatformPasswordResetToken_expiresAt_idx" ON "PlatformPasswordResetToken"("expiresAt");

ALTER TABLE "PlatformPasswordResetToken" ADD CONSTRAINT "PlatformPasswordResetToken_platformAdminId_fkey" FOREIGN KEY ("platformAdminId") REFERENCES "PlatformSuperAdmin"("id") ON DELETE CASCADE ON UPDATE CASCADE;