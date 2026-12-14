-- Workspace free trial and durable reminder delivery.
--
-- Additive only: two new tables, no existing business, financial,
-- subscription or payment row is changed. The trial is its own lifecycle, not
-- a fabricated subscription: no ZeliSubscription, invoice or payment row is
-- created by this migration or by the trial code.
--
-- Rollback: DROP TABLE "WorkspaceTrialReminder"; DROP TABLE "WorkspaceTrial";
-- Safe while no trial depends on retained business history.

-- CreateTable
CREATE TABLE "WorkspaceTrial" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planCode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "standardKey" TEXT,
    "activatedByUserId" TEXT,
    "activatedByEmail" TEXT,
    "startedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "convertedAt" TIMESTAMP(3),
    "convertedSubscriptionId" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledByEmail" TEXT,
    "cancellationReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceTrial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceTrialReminder" (
    "id" TEXT NOT NULL,
    "trialId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "recipientKey" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "providerMessageId" TEXT,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "nextAttemptAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceTrialReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceTrial_tenantId_standardKey_key" ON "WorkspaceTrial"("tenantId", "standardKey");
CREATE INDEX "WorkspaceTrial_status_expiresAt_idx" ON "WorkspaceTrial"("status", "expiresAt");
CREATE INDEX "WorkspaceTrial_tenantId_createdAt_idx" ON "WorkspaceTrial"("tenantId", "createdAt");
CREATE UNIQUE INDEX "WorkspaceTrialReminder_trialId_event_recipientKey_channel_key" ON "WorkspaceTrialReminder"("trialId", "event", "recipientKey", "channel");
CREATE INDEX "WorkspaceTrialReminder_status_nextAttemptAt_idx" ON "WorkspaceTrialReminder"("status", "nextAttemptAt");
CREATE INDEX "WorkspaceTrialReminder_trialId_event_idx" ON "WorkspaceTrialReminder"("trialId", "event");

-- AddForeignKey
ALTER TABLE "WorkspaceTrial" ADD CONSTRAINT "WorkspaceTrial_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "BusinessTenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceTrial" ADD CONSTRAINT "WorkspaceTrial_planId_fkey" FOREIGN KEY ("planId") REFERENCES "ZeliPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkspaceTrialReminder" ADD CONSTRAINT "WorkspaceTrialReminder_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES "WorkspaceTrial"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A trial cannot be half-created: an activated trial has both timestamps, and
-- the one ordinary trial is exactly 14 x 24 hours from the recorded start. The
-- exceptional trial leaves standardKey NULL and may use another bounded length.
ALTER TABLE "WorkspaceTrial" ADD CONSTRAINT "WorkspaceTrial_lifecycle_check" CHECK (
  "status" IN ('pending', 'active', 'converted', 'expired', 'cancelled')
  AND (
    ("status" = 'pending' AND "startedAt" IS NULL AND "expiresAt" IS NULL)
    OR (
      "status" <> 'pending'
      AND "startedAt" IS NOT NULL
      AND "expiresAt" IS NOT NULL
      AND "expiresAt" > "startedAt"
      AND ("standardKey" IS NULL OR "expiresAt" = "startedAt" + interval '14 days')
    )
  )
  AND ("status" <> 'converted' OR "convertedAt" IS NOT NULL)
  AND ("status" <> 'cancelled' OR "cancelledAt" IS NOT NULL)
);

ALTER TABLE "WorkspaceTrialReminder" ADD CONSTRAINT "WorkspaceTrialReminder_identity_check" CHECK (
  "event" IN ('trial_3d', 'trial_1d', 'trial_expiry')
  AND "channel" IN ('in_app', 'email')
  AND "status" IN ('pending', 'sent', 'failed', 'suppressed')
  AND ("channel" <> 'in_app' OR "recipientKey" = 'tenant')
);
