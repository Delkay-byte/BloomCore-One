"use server";

import { db } from "@/lib/db";
import { requireTenantAdminMomo, requireTenantAdminMomoReadOnly, assertTenantEntity } from "@/lib/tenant";
import { locationDetailsSchema } from "@/lib/validations";
import { checkPackageLimit } from "@/lib/pricing/limits";
import { createAuditLog } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { validateStatusTransition } from "@/lib/security/status";
import {
  generateUniqueLocationCode,
  isLocationCodeConflict,
} from "@/lib/location-code";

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
 * so two businesses can both run a location with the same code.
 *
 * Previously getActiveLocations() and getLocationById() had no authorization
 * guard at all and returned data across the whole database.
 */

/**
 * Create a location and allocate its code on the server.
 *
 * The administrator supplies the business details only. The code is generated
 * here, inside the create path, so a location cannot exist without one: there
 * is no state in which the row is written and the code is filled in later.
 *
 * Collision handling: a candidate is pre-checked for readability, then the
 * unique (tenantId, code) index is the real authority. A concurrent insert that
 * loses the race raises P2002 and the whole create is retried with a fresh
 * code. Only a code conflict is retried; any other failure is reported as is.
 */
export async function createLocation(
  formData: FormData
): Promise<ActionResponse> {
  const ctx = await requireTenantAdminMomo();

  // `code` is deliberately not read: a posted code is ignored, not trusted.
  const raw = {
    name: (formData.get("name") as string)?.trim(),
    description: (formData.get("description") as string)?.trim() || undefined,
    address: (formData.get("address") as string)?.trim() || undefined,
    contactPhone: (formData.get("contactPhone") as string)?.trim() || undefined,
    status: (formData.get("status") as string) || "active",
  };

  const validated = locationDetailsSchema.safeParse(raw);
  if (!validated.success) {
    return { success: false, error: validated.error.issues[0].message };
  }

  const limit = await checkPackageLimit(ctx.tenantId, "locations", {
    userId: ctx.userId,
  });
  if (!limit.allowed) {
    return { success: false, error: limit.message ?? "Package limit reached" };
  }

  const attempts = 8;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const code = await generateUniqueLocationCode(async (candidate) => {
      const clash = await db.location.findFirst({
        where: { code: candidate, tenantId: ctx.tenantId },
        select: { id: true },
      });
      return Boolean(clash);
    });

    try {
      const location = await db.location.create({
        data: { ...validated.data, tenantId: ctx.tenantId, code },
      });

      await createAuditLog({
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        action: "location.created",
        entityType: "location",
        entityId: location.id,
        details: {
          name: location.name,
          code: location.code,
          codeSource: "server_generated",
          codeAttempt: attempt + 1,
        },
      });

      revalidatePath("/admin/locations");
      revalidatePath("/admin/dashboard");
      return { success: true, data: location };
    } catch (error) {
      // Another create took this code between the pre-check and the insert.
      // Retry with a new candidate; never surface a code collision to the user.
      if (isLocationCodeConflict(error)) continue;
      return { success: false, error: "The location could not be created. Please try again." };
    }
  }

  return {
    success: false,
    error: "A unique location code could not be allocated. Please try again.",
  };
}

/**
 * Update a location's business details.
 *
 * The code is immutable after creation. A posted `code` is ignored and the
 * stored value is never rewritten, so existing codes survive edits and no
 * administrator can move a code onto another location.
 */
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

  const validated = locationDetailsSchema.safeParse(raw);
  if (!validated.success) {
    return { success: false, error: validated.error.issues[0].message };
  }

  const location = await db.location.update({
    where: { id: locationId },
    data: validated.data,
  });

  await createAuditLog({
    userId: ctx.userId,
    tenantId: ctx.tenantId,
    action: "location.updated",
    entityType: "location",
    entityId: locationId,
    details: { name: location.name, code: location.code, codeUnchanged: true },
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
  const ctx = await requireTenantAdminMomoReadOnly();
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
