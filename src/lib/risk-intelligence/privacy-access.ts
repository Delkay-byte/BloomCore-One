import { db } from "@/lib/db";

/**
 * The privacy-review workspace is closed by default. Access is a platform
 * grant stored in RiskPrivacyAccess for one user; a tenant role alone never
 * opens it. Callers use the same check for navigation and for the page so the
 * two can never disagree.
 */
export async function hasActivePrivacyAccess(
  userId: string | null | undefined
): Promise<boolean> {
  if (!userId) return false;
  const grant = await db.riskPrivacyAccess.findFirst({
    where: { userId, active: true },
    select: { id: true },
  });
  return Boolean(grant);
}
