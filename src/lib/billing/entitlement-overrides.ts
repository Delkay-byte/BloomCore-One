import { db } from "@/lib/db";

/**
 * Tenant-specific entitlement exceptions.
 *
 * The published package limit is global and never changes because one business
 * was granted an exception. An approved exception is a separate, time-bound row
 * that the guard reads for one tenant during one subscription term. When the
 * term ends the exception ends with it, and the package limit applies again.
 */

export type OverrideFeature = "locations" | "staff";

export interface EntitlementOverrideView {
  id: string;
  feature: string;
  baseLimit: number;
  grantedLimit: number;
  effectiveFrom: Date;
  effectiveTo: Date;
  scope: string | null;
  reason: string;
  approvedByEmail: string;
}

export const OVERRIDE_FEATURES: OverrideFeature[] = ["locations", "staff"];

/**
 * Pure resolution: an exception can only ever raise a finite published limit.
 * An unlimited package stays unlimited, and an exception never lowers a limit.
 */
export function applyOverrideLimit(
  planLimit: number | null,
  override: Pick<EntitlementOverrideView, "grantedLimit"> | null
): number | null {
  if (planLimit === null) return null;
  if (!override) return planLimit;
  return Math.max(planLimit, override.grantedLimit);
}

export async function activeEntitlementOverride(
  tenantId: string,
  subscriptionId: string,
  feature: OverrideFeature,
  now: Date = new Date()
): Promise<EntitlementOverrideView | null> {
  const row = await db.subscriptionEntitlementOverride.findFirst({
    where: {
      tenantId,
      subscriptionId,
      feature,
      status: "active",
      effectiveFrom: { lte: now },
      effectiveTo: { gt: now },
    },
    orderBy: { grantedLimit: "desc" },
    select: {
      id: true,
      feature: true,
      baseLimit: true,
      grantedLimit: true,
      effectiveFrom: true,
      effectiveTo: true,
      scope: true,
      reason: true,
      approvedByEmail: true,
    },
  });
  return row ?? null;
}

/** All current exceptions for a tenant, for read-only display. */
export async function currentEntitlementOverrides(
  tenantId: string,
  now: Date = new Date()
): Promise<EntitlementOverrideView[]> {
  const rows = await db.subscriptionEntitlementOverride.findMany({
    where: { tenantId, status: "active", effectiveTo: { gt: now } },
    orderBy: { feature: "asc" },
    select: {
      id: true,
      feature: true,
      baseLimit: true,
      grantedLimit: true,
      effectiveFrom: true,
      effectiveTo: true,
      scope: true,
      reason: true,
      approvedByEmail: true,
    },
  });
  return rows;
}
