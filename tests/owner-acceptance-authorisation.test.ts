/**
 * The permanent grant is a platform-superadmin operation.
 *
 * No tenant administrator, browser payload or operator-supplied email can
 * authorise it: the action wrapper reads the verified platform session first.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";

const requirePlatformAdmin = vi.fn();
vi.mock("@/lib/platform-auth", () => ({ requirePlatformAdmin: () => requirePlatformAdmin() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { grantOwnerAcceptanceAction } from "@/lib/actions/owner-entitlement.actions";

beforeEach(async () => {
  await cleanDatabase();
  requirePlatformAdmin.mockReset();
});

describe("owner acceptance platform authorisation", () => {
  it("refuses an unauthenticated caller before writing anything", async () => {
    requirePlatformAdmin.mockRejectedValue(new Error("REDIRECT:/platform/login"));
    const tenant = await createTestTenant({ momo: true, susu: false, subscription: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, subscription: false });

    await expect(
      grantOwnerAcceptanceAction({
        tenantId: tenant.id,
        beneficiaryUserId: admin.id,
        reason: "Should never be written",
      })
    ).rejects.toThrow(/REDIRECT/);
    expect(await prisma.accountEntitlement.count()).toBe(0);
  });
});
