/**
 * Location codes are allocated by the server. These tests call the real
 * server actions with a verified tenant session and a disposable database.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";

const { mockCookieStore } = vi.hoisted(() => ({
  mockCookieStore: new Map<string, string>(),
}));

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

import { createLocation, updateLocation } from "@/lib/actions/location.actions";
import {
  generateUniqueLocationCode,
  isLocationCode,
  isUniqueConstraintError,
  locationCodeCandidate,
} from "@/lib/location-code";

const JWT_SECRET = new TextEncoder().encode("test-secret-for-vitest");

async function signIn(user: { id: string; email: string }) {
  const now = Math.floor(Date.now() / 1000);
  mockCookieStore.clear();
  mockCookieStore.set(
    "bik-admin-session",
    await new SignJWT({
      userId: user.id,
      email: user.email,
      fullName: "Test Admin",
      role: "admin",
      modules: ["momo"],
      module: "admin",
      tokenVersion: 0,
      lastActivityAt: now,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(now)
      .setExpirationTime("1h")
      .sign(JWT_SECRET)
  );
}

function locationForm(name: string) {
  const form = new FormData();
  form.set("name", name);
  form.set("description", "Synthetic test location");
  form.set("status", "active");
  return form;
}

beforeEach(async () => {
  await cleanDatabase();
  mockCookieStore.clear();
});

describe("server-generated location codes", () => {
  it("creates a readable, unique code even when the browser supplies none", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await signIn(admin);

    const created = await createLocation(locationForm("Accra Central"));
    expect(created.success).toBe(true);

    const row = await prisma.location.findFirstOrThrow({
      where: { tenantId: tenant.id, name: "Accra Central" },
    });
    expect(isLocationCode(row.code)).toBe(true);
    expect(row.code).toMatch(/^LOC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
  });

  it("never reuses a code within one tenant", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await signIn(admin);

    for (let i = 0; i < 12; i++) {
      const result = await createLocation(locationForm(`Branch ${i}`));
      expect(result.success).toBe(true);
    }
    const rows = await prisma.location.findMany({ where: { tenantId: tenant.id } });
    expect(rows).toHaveLength(12);
    expect(new Set(rows.map((row) => row.code)).size).toBe(12);
  });

  it("preserves an existing code when a location is renamed or deactivated", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await signIn(admin);
    const existing = await prisma.location.create({
      data: {
        tenantId: tenant.id,
        name: "Old Name",
        code: "LOC-AAAAAA",
        status: "active",
      },
    });

    const form = locationForm("New Name");
    form.set("status", "inactive");
    const updated = await updateLocation(existing.id, form);
    expect(updated.success).toBe(true);

    const row = await prisma.location.findUniqueOrThrow({ where: { id: existing.id } });
    expect(row.code).toBe("LOC-AAAAAA");
    expect(row.name).toBe("New Name");
    expect(row.status).toBe("inactive");
  });

  it("does not let a client choose or overwrite a code", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await signIn(admin);

    const form = locationForm("Client Code Attempt");
    form.set("code", "HACKED");
    const created = await createLocation(form);
    expect(created.success).toBe(true);
    const row = await prisma.location.findFirstOrThrow({
      where: { tenantId: tenant.id, name: "Client Code Attempt" },
    });
    expect(row.code).not.toBe("HACKED");
    expect(isLocationCode(row.code)).toBe(true);

    const update = locationForm("Client Code Attempt");
    update.set("code", "HACKED");
    const changed = await updateLocation(row.id, update);
    expect(changed.success).toBe(true);
    const after = await prisma.location.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.code).toBe(row.code);
  });

  it("retries a pre-check collision and recognises Prisma P2002", async () => {
    let calls = 0;
    const code = await generateUniqueLocationCode(
      async () => {
        calls += 1;
        return calls < 3;
      },
      { candidate: () => `LOC-TEST${String(calls).padStart(2, "0")}` }
    );
    expect(code).toBe("LOC-TEST02");
    expect(isUniqueConstraintError({ code: "P2002" })).toBe(true);
    expect(isUniqueConstraintError(new Error("other"))).toBe(false);
  });

  it("uses an unambiguous alphabet and a stable LOC prefix", () => {
    for (let i = 0; i < 50; i++) {
      const code = locationCodeCandidate();
      expect(isLocationCode(code)).toBe(true);
      expect(code.slice("LOC-".length)).not.toMatch(/[01IO]/);
    }
  });
});
