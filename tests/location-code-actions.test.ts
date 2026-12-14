/**
 * Location codes at the server-action boundary.
 *
 * Real actions, real database. The checks that matter here are the ones a
 * browser cannot pass: the code is generated rather than accepted, an edit
 * cannot rewrite it, another tenant cannot touch it, and a non-administrator
 * cannot create a location at all.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";

const { mockCookieStore } = vi.hoisted(() => ({ mockCookieStore: new Map<string, string>() }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mockCookieStore.has(name) ? { name, value: mockCookieStore.get(name)! } : undefined,
    set: (name: string, value: string) => mockCookieStore.set(name, value),
    delete: (name: string) => mockCookieStore.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { createLocation, updateLocation, getLocations } from "@/lib/actions/location.actions";
import { isLocationCode } from "@/lib/location-code";

const JWT_SECRET = new TextEncoder().encode("test-secret-for-vitest");

async function setSession(module: "admin" | "momo", user: { id: string; email: string }) {
  const now = Math.floor(Date.now() / 1000);
  mockCookieStore.clear();
  mockCookieStore.set(
    module === "admin" ? "bik-admin-session" : "bik-worker-session",
    await new SignJWT({
      userId: user.id,
      email: user.email,
      fullName: "Test",
      role: module === "admin" ? "admin" : "worker",
      modules: ["momo"],
      module,
      tokenVersion: 0,
      lastActivityAt: now,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(now)
      .setExpirationTime("1h")
      .sign(JWT_SECRET)
  );
}

function locationForm(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("createLocation", () => {
  it("generates a code when the administrator supplies only the details", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await setSession("admin", admin);

    const result = await createLocation(
      locationForm({ name: "Accra Central", address: "High Street", status: "active" })
    );

    expect(result.success).toBe(true);
    const created = result.data as { id: string; code: string; name: string };
    expect(created.code).toMatch(/^LOC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
    expect(isLocationCode(created.code)).toBe(true);
    expect(created.name).toBe("Accra Central");

    const stored = await prisma.location.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.code).toBe(created.code);
    expect(stored.tenantId).toBe(tenant.id);
  });

  it("ignores a code posted by the client", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await setSession("admin", admin);

    const result = await createLocation(
      locationForm({ name: "Tamale", code: "HACKED-1", status: "active" })
    );

    expect(result.success).toBe(true);
    const created = result.data as { code: string };
    expect(created.code).not.toBe("HACKED-1");
    expect(isLocationCode(created.code)).toBe(true);
  });

  it("gives two locations in the same tenant different codes", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await setSession("admin", admin);

    const first = await createLocation(locationForm({ name: "Branch One" }));
    const second = await createLocation(locationForm({ name: "Branch Two" }));
    expect(first.success && second.success).toBe(true);
    const a = (first.data as { code: string }).code;
    const b = (second.data as { code: string }).code;
    expect(a).not.toBe(b);
  });

  it("enforces uniqueness at the database level", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    await prisma.location.create({ data: { tenantId: tenant.id, name: "One", code: "LOC-AAAAAA" } });

    // The database, not the pre-check, is the guarantee.
    await expect(
      prisma.location.create({ data: { tenantId: tenant.id, name: "Two", code: "LOC-AAAAAA" } })
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("records the generated code and its source in the audit trail", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await setSession("admin", admin);

    const result = await createLocation(locationForm({ name: "Kumasi" }));
    expect(result.success).toBe(true);
    const created = result.data as { id: string; code: string };

    const audit = await prisma.auditLog.findFirst({
      where: { action: "location.created", entityId: created.id },
    });
    expect(audit).not.toBeNull();
    const details = JSON.parse(audit!.details ?? "{}");
    expect(details.code).toBe(created.code);
    expect(details.codeSource).toBe("server_generated");
  });

  it("refuses a worker session", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const location = await prisma.location.create({
      data: { tenantId: tenant.id, name: "Shop", code: "LOC-SHOP01" },
    });
    const worker = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `worker-${Date.now()}@test.invalid`,
        fullName: "Worker",
        role: "worker",
        status: "active",
        passwordHash: "x",
        momoEnabled: true,
        locationId: location.id,
      },
    });
    await setSession("momo", worker);

    await expect(createLocation(locationForm({ name: "Sneaky" }))).rejects.toThrow(/REDIRECT/);
    expect(await prisma.location.count({ where: { tenantId: tenant.id } })).toBe(1);
  });
});

describe("updateLocation", () => {
  it("never changes an existing code, even when one is posted", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await setSession("admin", admin);

    const created = await createLocation(locationForm({ name: "Takoradi" }));
    const original = (created.data as { id: string; code: string }).code;

    const updated = await updateLocation(
      (created.data as { id: string }).id,
      locationForm({ name: "Takoradi Market", code: "NEW-CODE", status: "active" })
    );

    expect(updated.success).toBe(true);
    const stored = await prisma.location.findUniqueOrThrow({
      where: { id: (created.data as { id: string }).id },
    });
    expect(stored.code).toBe(original);
    expect(stored.name).toBe("Takoradi Market");
  });

  it("preserves codes created before automatic generation existed", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await setSession("admin", admin);

    const legacy = await prisma.location.create({
      data: { tenantId: tenant.id, name: "Legacy Branch", code: "ACC-001" },
    });

    await updateLocation(legacy.id, locationForm({ name: "Legacy Branch Renamed" }));

    const stored = await prisma.location.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(stored.code).toBe("ACC-001");
  });

  it("refuses a location that belongs to another tenant", async () => {
    const tenantA = await createTestTenant({ momo: true, susu: false, name: "A" });
    const tenantB = await createTestTenant({ momo: true, susu: false, name: "B" });
    const adminA = await createTestAdmin({ tenantId: tenantA.id, momo: true, susu: false });
    await setSession("admin", adminA);

    const foreign = await prisma.location.create({
      data: { tenantId: tenantB.id, name: "Not Yours", code: "LOC-FOREIGN" },
    });

    const result = await updateLocation(foreign.id, locationForm({ name: "Hijacked" }));
    expect(result.success).toBe(false);
    const stored = await prisma.location.findUniqueOrThrow({ where: { id: foreign.id } });
    expect(stored.name).toBe("Not Yours");
  });

  it("only lists the authenticated tenant's locations", async () => {
    const tenantA = await createTestTenant({ momo: true, susu: false, name: "A" });
    const tenantB = await createTestTenant({ momo: true, susu: false, name: "B" });
    const adminA = await createTestAdmin({ tenantId: tenantA.id, momo: true, susu: false });
    await setSession("admin", adminA);

    await prisma.location.create({
      data: { tenantId: tenantA.id, name: "Mine", code: "LOC-MINE01" },
    });
    await prisma.location.create({
      data: { tenantId: tenantB.id, name: "Theirs", code: "LOC-THEIR1" },
    });

    const list = (await getLocations()) as Array<{ name: string }>;
    expect(list.map((row) => row.name)).toEqual(["Mine"]);
  });
});
