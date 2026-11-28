import { TAB_ASSERTION_POLICY } from "./tab-assertion";

/**
 * Subscription-assertion policy — the edge-safe half of the subscription gate.
 *
 * The tab assertion is the only routing input the middleware can verify without
 * database access, so its subscription contract must be explicit and versioned:
 *
 *   - the assertion must be signed (checked by verifyTabAssertion),
 *   - it must carry the current signed policy version,
 *   - every business-tenant surface must carry a server-resolved state.
 *
 * An assertion that predates the policy, or that has no state at all, is
 * treated as stale rather than "allowed". Stale never means "signed out": the
 * middleware hands the browser to the transparent refresh page, which uses the
 * existing tab proof to mint a current assertion without a login loop.
 */
export const BUSINESS_SURFACES = ["admin", "momo", "susu"] as const;
export type BusinessSurface = (typeof BUSINESS_SURFACES)[number];

export interface AssertionPolicyInput {
  /** Tab surface carried by the assertion. */
  module?: string;
  /** "platform" for platform console sessions; tenant sessions omit it. */
  kind?: string;
  /** Server-resolved subscription state: "ok" or a blocked reason. */
  sub?: string;
  /** Signed assertion-policy version. */
  pol?: number;
}

export type SubscriptionAssertionStatus =
  | { status: "not_applicable" }
  | { status: "current"; blocked: false }
  | { status: "current"; blocked: true; reason: string }
  | { status: "stale"; why: "policy" | "missing_state" };

function isBusinessSurface(module: string | undefined): module is BusinessSurface {
  return module === "admin" || module === "momo" || module === "susu";
}

/**
 * Does this assertion gate a paid business surface?
 *
 * Platform console sessions own no tenant and are exempt. The selection
 * surface runs before a tenant is chosen. The customer portal is a separate
 * identity realm and is deliberately not covered by the business subscription.
 */
export function requiresSubscriptionState(input: AssertionPolicyInput): boolean {
  return input.kind !== "platform" && isBusinessSurface(input.module);
}

export function subscriptionAssertionStatus(
  input: AssertionPolicyInput
): SubscriptionAssertionStatus {
  if (!requiresSubscriptionState(input)) return { status: "not_applicable" };
  if (input.pol !== TAB_ASSERTION_POLICY) return { status: "stale", why: "policy" };
  const state = typeof input.sub === "string" ? input.sub.trim() : "";
  if (!state) return { status: "stale", why: "missing_state" };
  if (state === "ok") return { status: "current", blocked: false };
  return { status: "current", blocked: true, reason: state };
}

/** Only same-origin, absolute paths may be used as a post-refresh return URL. */
export function safeRefreshTarget(raw: string | null | undefined): string {
  if (!raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export function assertionRefreshHref(target: string): string {
  return "/auth/refresh?next=" + encodeURIComponent(safeRefreshTarget(target));
}
