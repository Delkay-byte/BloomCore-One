"use server";

import { db } from "@/lib/db";
import { requireTenantAdminMomo, assertTenantEntity } from "@/lib/tenant";
import { locationSchema } from "@/lib/validations";
import { checkPackageLimit } from "@/lib/pricing/limits";
import { createAuditLog } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { validateStatusTransition } from "@/lib/security/status";
import { generateUniqueLocationCode, isUniqueConstraintError } from "@/lib/location-code";

export interface ActionResponse {
  success: boolean;
  error?: string;
  data?: unknown;
}

/**
 * MoMo locations are tenant-owned.
 *
 * Every function here resolves the tenant from the server session and scopes
 * its query by tenantId. Location codes are unique per tenant (not globally),
 * so two businesses can both run the same human-readable branch code. New
 * codes are generated server-side; existing codes are never rewritten.
 *
 * Previously getActiveLocations() and getLocationById() had no authorization
 * guard at all and returned data across the whole database.
 */

export async function createLocation(
  formData: FormData
): Promise<ActionResponse> {
  const ctx = await requireTenantAdminMomo();

  const raw = {
    name: (formData.get("name") as string)?.trim(),
    description: (formData.get("description") as string)?.trim() || undefined,
    address: (formData.get("address") as string)?.trim() || undefined,
    contactPhone: (formData.get("contactPhone") as string)?.trim() || undefined,
    status: (formData.get("status") as string) || "active",
  };

  const validated = locationSchema.safeParse(raw);
  if (!validated.success) {
    return { success: false, error: validated.error.issues[0].message };
  }

  const limit = await checkPackageLimit(ctx.tenantId, "locations");
  if (!limit.allowed) {
    return { success: false, error: limit.message ?? "Package limit reached" };
  }

  // The browser never chooses the code. The unique constraint is the final
  // authority for concurrent creates, so a collision is retried with fresh
  // random material instead of trusting the pre-check alone.
  let location: Awaited<ReturnType<typeof db.location.create>> | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = await generateUniqueLocationCode(async (candidate) =>
      Boolean(
        await db.location.findFirst({
          where: { tenantId: ctx.tenantId, code: candidate },
          select: { id: true },
        })
      )
    );
    try {
      location = await db.location.create({
        data: { ...validated.data, code, tenantId: ctx.tenantId },
      });
      break;
    } catch (error) {
      if (isUniqueConstraintError(error) && attempt < 5) continue;
      throw error;
    }
  }
  if (!location) {
    return { success: false, error: "Unable to allocate a unique location code. Please try again." };
  }

  await createAuditLog({
    userId: ctx.userId,
    action: "location.created",
    entityType: "location",
    entityId: location.id,
    details: { name: location.name, code: location.code },
  });

  revalidatePath("/admin/locations");
  revalidatePath("/admin/dashboard");
  return { success: true, data: location };
}

export async function updateLocation(
  locationId: string,
  formData: FormData
): Promise<ActionResponse> {
  const ctx = await requireTenantAdminMomo();

  // The location must belong to the authenticated tenant.
  if (!(await assertTenantEntity("location", locationId, ctx))) {
    return { success: false, error: "Location not found" };
  }

  const raw = {
    name: (formData.get("name") as string)?.trim(),
    description: (formData.get("description") as string)?.trim() || undefined,
    address: (formData.get("address") as string)?.trim() || undefined,
    contactPhone: (formData.get("contactPhone") as string)?.trim() || undefined,
    status: (formData.get("status") as string) || "active",
  };

  const validated = locationSchema.safeParse(raw);
  if (!validated.success) {
    return { success: false, error: validated.error.issues[0].message };
  }

  // The existing code is preserved. Renaming a location must never break
  // workers, daily accounts, transfers or reports that refer to it.
  const location = await db.location.update({
    where: { id: locationId },
    data: validated.data,
  });

  await createAuditLog({
    userId: ctx.userId,
    action: "location.updated",
    entityType: "location",
    entityId: locationId,
    details: { name: location.name, code: location.code },
  });

  revalidatePath("/admin/locations");
  revalidatePath(`/admin/locations/${locationId}`);
  revalidatePath("/admin/dashboard");
  return { success: true, data: location };
}

export async function toggleLocationStatus(
  locationId: string,
  newStatus: string
): Promise<ActionResponse> {
  const ctx = await requireTenantAdminMomo();

  if (!(await assertTenantEntity("location", locationId, ctx))) {
    return { success: false, error: "Location not found" };
  }

  const existing = await db.location.findFirst({
    where: { id: locationId, tenantId: ctx.tenantId },
    select: { status: true },
  });
  if (!existing) return { success: false, error: "Location not found" };
  const check = validateStatusTransition(existing.status, newStatus);
  if (!check.ok) return { success: false, error: check.error };

  const location = await db.location.update({
    where: { id: locationId },
    data: { status: check.status },
  });

  await createAuditLog({
    userId: ctx.userId,
    action: `location.${newStatus === "active" ? "activated" : "deactivated"}`,
    entityType: "location",
    entityId: locationId,
    details: { name: location.name, status: newStatus },
  });

  revalidatePath("/admin/locations");
  revalidatePath(`/admin/locations/${locationId}`);
  revalidatePath("/admin/dashboard");
  return { success: true, data: location };
}

export async function getLocations() {
  const ctx = await requireTenantAdminMomo();
  return db.location.findMany({
    where: { tenantId: ctx.tenantId },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { users: true, dailyAccounts: true } } },
  });
}

/**
 * Active locations for the authenticated tenant.
 * Now guarded — previously this returned every active location on the platform
 * to any caller.
 */
export async function getActiveLocations() {
  const ctx = await requireTenantAdminMomo();
  return db.location.findMany({
    where: { status: "active", tenantId: ctx.tenantId },
    orderBy: { name: "asc" },
  });
}

/**
 * A single location, scoped to the authenticated tenant.
 * Now guarded — previously this returned any location by id to any caller.
 */
export async function getLocationById(id: string) {
  const ctx = await requireTenantAdminMomo();
  return db.location.findFirst({
    where: { id, tenantId: ctx.tenantId },
    include: {
      users: {
        select: {
          id: true,
          fullName: true,
          email: true,
          role: true,
          status: true,
        },
      },
    },
  });
}
