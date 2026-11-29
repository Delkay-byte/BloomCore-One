-- Customer acknowledgement of the published privacy notice. This is evidence of
-- receipt for one customer and one notice version, not consent to processing.
-- Additive only; no existing customer record is changed.

CREATE TABLE "CustomerPrivacyNoticeAcceptance" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "customerId" TEXT NOT NULL,
    "noticeVersion" TEXT NOT NULL,
    "noticeTitle" TEXT NOT NULL,
    "documentPath" TEXT NOT NULL,
    "documentSha256" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipHash" TEXT,
    "userAgentHash" TEXT,

    CONSTRAINT "CustomerPrivacyNoticeAcceptance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CustomerPrivacyNoticeAcceptance_customerId_noticeVersion_key"
  ON "CustomerPrivacyNoticeAcceptance"("customerId", "noticeVersion");
CREATE INDEX "CustomerPrivacyNoticeAcceptance_tenantId_idx"
  ON "CustomerPrivacyNoticeAcceptance"("tenantId");
CREATE INDEX "CustomerPrivacyNoticeAcceptance_noticeVersion_idx"
  ON "CustomerPrivacyNoticeAcceptance"("noticeVersion");

ALTER TABLE "CustomerPrivacyNoticeAcceptance"
  ADD CONSTRAINT "CustomerPrivacyNoticeAcceptance_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "Customer"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
