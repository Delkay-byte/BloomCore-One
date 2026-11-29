/**
 * Phase 1 C8 — the audit trail is append-only at the database level.
 *
 * The guarantee is enforced by a trigger on both audit tables, not by
 * convention in application code, so a future code path (or a compromised
 * application role) cannot rewrite history by accident. Only the sanctioned
 * retention window can delete.
 *
 * Honest threat model: this defends against application defects, a compromised
 * application role and operator error. It does not defend against a database
 * superuser, who can drop the trigger.
 */

import { beforeEach, afterAll, describe, expect, it } from "vitest";
import { createPrismaClient } from "@/lib/prisma-client";
import { openAuditRetentionWindow } from "@/lib/audit-retention";
import { assertDisposablePostgresTarget } from "./pg-safety";

const pgTarget = assertDisposablePostgresTarget(process.env.PG_DATABASE_URL);
const prisma = createPrismaClient(pgTarget.url);

async function resetAuditTables() {
  await prisma.$transaction(async (tx) => {
    await openAuditRetentionWindow(tx);
    await tx.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog","PlatformAuditLog" RESTART IDENTITY`
    );
  });
}

async function auditRow(action = "test.probe") {
  return prisma.auditLog.create({
    data: {
      userId: "test-actor",
      action,
      entityType: "auditProbe",
      entityId: "probe-1",
      details: JSON.stringify({ note: "synthetic" }),
    },
  });
}

async function platformRow() {
  return prisma.platformAuditLog.create({
    data: {
      actorEmail: "operator@example.com",
      action: "test.platform_probe",
      entityType: "auditProbe",
      entityId: "probe-1",
      reason: "synthetic",
    },
  });
}

describe("append-only audit trail (PostgreSQL)", () => {
  beforeEach(async () => {
    await resetAuditTables();
  });

  afterAll(async () => {
    await resetAuditTables();
    await prisma.$disconnect();
  });

  it("refuses to update an audit row", async () => {
    const row = await auditRow();
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "AuditLog" SET action = 'tampered' WHERE id = $1`,
        row.id
      )
    ).rejects.toThrow(/append-only/i);

    const unchanged = await prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } });
    expect(unchanged.action).toBe("test.probe");
  });

  it("refuses to delete an audit row", async () => {
    const row = await auditRow();
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE id = $1`, row.id)
    ).rejects.toThrow(/append-only/i);
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it("refuses to truncate the audit table", async () => {
    await auditRow();
    await expect(
      prisma.$executeRawUnsafe(`TRUNCATE TABLE "AuditLog"`)
    ).rejects.toThrow(/append-only/i);
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it("protects the platform audit trail the same way", async () => {
    const row = await platformRow();
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "PlatformAuditLog" SET action = 'tampered' WHERE id = $1`,
        row.id
      )
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM "PlatformAuditLog" WHERE id = $1`, row.id)
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$executeRawUnsafe(`TRUNCATE TABLE "PlatformAuditLog"`)
    ).rejects.toThrow(/append-only/i);
    expect(await prisma.platformAuditLog.count()).toBe(1);
  });

  it("installs and enables the guard triggers", async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ tgname: string; tgenabled: string }>>(
      `SELECT t.tgname, t.tgenabled::text AS tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relname IN ('AuditLog','PlatformAuditLog') AND NOT t.tgisinternal ORDER BY t.tgname`
    );
    expect(rows.map((row) => row.tgname)).toEqual([
      "AuditLog_append_only",
      "AuditLog_no_truncate",
      "PlatformAuditLog_append_only",
      "PlatformAuditLog_no_truncate",
    ]);
    expect(rows.every((row) => row.tgenabled === "O")).toBe(true);
  });

  it("allows a maintenance delete only inside the retention window", async () => {
    await auditRow("retention.one");
    await auditRow("retention.two");

    await prisma.$transaction(async (tx) => {
      await openAuditRetentionWindow(tx);
      await tx.auditLog.deleteMany({});
    });
    expect(await prisma.auditLog.count()).toBe(0);

    // The window is LOCAL to that transaction: a plain delete afterwards is
    // refused again.
    const row = await auditRow("retention.three");
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE id = $1`, row.id)
    ).rejects.toThrow(/append-only/i);
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it("keeps append-only behaviour for the application write path", async () => {
    const row = await auditRow();
    // Prisma's own update path must hit the same guard.
    await expect(
      prisma.auditLog.update({ where: { id: row.id }, data: { action: "tampered" } })
    ).rejects.toThrow(/append-only/i);
    await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(
      /append-only/i
    );
  });
});
