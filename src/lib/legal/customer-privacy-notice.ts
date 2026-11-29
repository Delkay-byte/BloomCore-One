import { createHash } from "node:crypto";

/**
 * The customer-facing privacy notice is the published notice at /privacy.
 * The customer is asked to acknowledge receipt of that document; the
 * acknowledgement is not consent to processing and does not replace the
 * business's contractual agreement with MaaCash.
 *
 * The SHA-256 binds the acknowledgement to this version and document path.
 * Bump the version whenever the published notice changes in a way the customer
 * must re-read.
 */
const NOTICE_DESCRIPTOR = [
  "document=maaCash-customer-privacy-notice",
  "path=/privacy",
  "version=2026.1",
].join("|");

export const CUSTOMER_PRIVACY_NOTICE = Object.freeze({
  version: "2026.1",
  title: "MaaCash Customer Privacy Notice",
  path: "/privacy",
  sha256: createHash("sha256").update(NOTICE_DESCRIPTOR, "utf8").digest("hex"),
  statement:
    "Acknowledging receipt confirms that you have been shown this notice. It is not consent to processing and does not change any other agreement.",
});
