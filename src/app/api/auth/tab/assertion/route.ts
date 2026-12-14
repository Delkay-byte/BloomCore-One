import { NextResponse } from "next/server";
import { createTabAssertion, TAB_ASSERTION_SECONDS } from "@/lib/security/tab-assertion";
import { verifyTabProof } from "@/lib/security/tab-proof";
import { resolveActorSubscriptionAccess } from "@/lib/billing/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/auth/tab/assertion
 *
 * Refresh the route-gating assertion using the tab's proof-of-possession key.
 * The assertion is not a data credential; this route still requires a valid
 * signed proof and live SessionRecord.
 *
 * The assertion carries the server-resolved subscription state for tenant
 * sessions, computed here with database access from the canonical tenant —
 * never from anything the browser supplied. A tenant whose package cannot
 * start money operations receives a short-lived assertion (15 seconds) so a
 * confirmed payment takes effect on the next navigation instead of being
 * trapped behind a stale 120-second claim.
 */
const BLOCKED_ASSERTION_SECONDS = 15;

export async function POST(): Promise<Response> {
  const verified = await verifyTabProof("any");
  if (!verified) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const payload = verified.payload;
  const isTenantSession =
    payload.kind !== "platform" &&
    typeof payload.tenantId === "string" &&
    (verified.module === "admin" ||
      verified.module === "momo" ||
      verified.module === "susu");

  let subscription: { ok: boolean; reason?: string } | undefined;
  let ttl = TAB_ASSERTION_SECONDS;
  if (isTenantSession) {
    // Account-aware: the route-gating assertion must agree with the guards, or
    // an authorised account would be gated by a claim its own guards allow.
    const access = await resolveActorSubscriptionAccess(
      payload.tenantId as string,
      payload.userId
    );
    subscription = { ok: access.operable, reason: access.reason };
    if (!access.operable) ttl = BLOCKED_ASSERTION_SECONDS;
  }

  const assertion = await createTabAssertion({
    sessionId: verified.sessionId,
    module: verified.module,
    payload,
    subscription,
    ttlSeconds: ttl,
  });
  return NextResponse.json(
    {
      assertion,
      assertionExpiresIn: ttl,
      module: verified.module,
    },
    { headers: { "cache-control": "no-store" } }
  );
}
