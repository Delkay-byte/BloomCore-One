"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requirePlatformAdmin, type PlatformSession } from "@/lib/platform-auth";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { RATE_LIMITS } from "@/lib/security/config";
import { recordSecurityEvent } from "@/lib/security/events";
import {
  grantOwnerAcceptance,
  listOwnerAcceptance,
  revokeOwnerAcceptance,
} from "@/lib/billing/owner-entitlements";

export interface OwnerEntitlementPanel {
  admins: Array<{ id: string; fullName: string; email: string; status: string }>;
  grants: Array<{
    id: string;
    userId: string;
    userEmail: string;
    status: string;
    reason: string;
    grantedByEmail: string;
    effectiveFrom: string;
    revokedAt: string | null;
    revokedByEmail: string | null;
    revokeReason: string | null;
  }>;
  workspaceStatus: string;
}

async function requireSensitivePlatformOperator(session: PlatformSession, scope: string) {
  const limited = await consumeRateLimit(scope, session.adminId, RATE_LIMITS.adminSensitive);
  if (!limited.allowed) {
    recordSecurityEvent({
      event: "platform.sensitive_rate_limited",
      outcome: "blocked",
      actorType: "platform_admin",
      actorId: session.adminId,
      route: scope,
    });
    return { ok: false as const, error: "Too many administrative requests. Please wait and try again." };
  }
  return { ok: true as const };
}

/** Read-only panel data. The tenant id is chosen in the platform console. */
export async function getOwnerEntitlementPanel(tenantId: string): Promise<OwnerEntitlementPanel | null> {
  await requirePlatformAdmin();
  const tenant = await db.businessTenant.findUnique({
    where: { id: tenantId },
    select: { id: true, status: true },
  });
  if (!tenant) return null;

  const [admins, grants] = await Promise.all([
    db.user.findMany({
      where: { tenantId, role: "admin" },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, email: true, status: true },
    }),
    listOwnerAcceptance(tenantId),
  ]);
  const userIds = [...new Set(grants.map((grant) => grant.userId))];
  const users = await db.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, email: true },
  });
  const emailById = new Map(users.map((user) => [user.id, user.email]));

  return {
    admins,
    workspaceStatus: tenant.status,
    grants: grants.map((grant) => ({
      id: grant.id,
      userId: grant.userId,
      userEmail: emailById.get(grant.userId) ?? "unknown account",
      status: grant.status,
      reason: grant.reason,
      grantedByEmail: grant.grantedByEmail,
      effectiveFrom: grant.effectiveFrom.toISOString(),
      revokedAt: grant.revokedAt?.toISOString() ?? null,
      revokedByEmail: grant.revokedByEmail,
      revokeReason: grant.revokeReason,
    })),
  };
}

export async function grantOwnerAcceptanceAction(input: {
  tenantId: string;
  beneficiaryUserId: string;
  reason: string;
}): Promise<{ success: boolean; error?: string }> {
  const session = await requirePlatformAdmin();
  const gate = await requireSensitivePlatformOperator(session, "platform:owner-acceptance:grant");
  if (!gate.ok) return { success: false, error: gate.error };

  const result = await grantOwnerAcceptance({
    tenantId: input.tenantId,
    beneficiaryUserId: input.beneficiaryUserId,
    operator: { adminId: session.adminId, email: session.email },
    reason: input.reason,
  });
  if (!result.ok) return { success: false, error: result.error };
  revalidatePath(`/platform/tenants/${input.tenantId}`);
  return { success: true };
}

export async function revokeOwnerAcceptanceAction(input: {
  tenantId: string;
  entitlementId: string;
  reason: string;
}): Promise<{ success: boolean; error?: string }> {
  const session = await requirePlatformAdmin();
  const gate = await requireSensitivePlatformOperator(session, "platform:owner-acceptance:revoke");
  if (!gate.ok) return { success: false, error: gate.error };

  const result = await revokeOwnerAcceptance({
    entitlementId: input.entitlementId,
    operator: { adminId: session.adminId, email: session.email },
    reason: input.reason,
  });
  if (!result.ok) return { success: false, error: result.error };
  revalidatePath(`/platform/tenants/${input.tenantId}`);
  return { success: true };
}
