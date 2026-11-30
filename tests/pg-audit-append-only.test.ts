/**
 * Phase 1 C8 — the audit trail is append-only at the database level.
 *
 * Corrected after independent review: the previous guard trusted a
 * transaction-local setting (`maacash.audit_retention_purge='on'`) that any
 * role can set. Authority is now membership of `maacash_audit_maintenance`,
 * a role the application role is not granted.
 *
 * Every adversarial attempt below runs as `maacash_app_test`, a NOSUPERUSER
 * role that holds UPDATE/DELETE/TRUNCATE on the audit tables on purpose, so a
 * refusal proves the trigger and not a missing privilege. The connection
 * itself is the database owner (a superuser), which stays inside the
 * documented threat boundary: a superuser can drop the trigger.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPrismaClient } from "@/lib/prisma-client";
import { openAuditRetentionWindow, purgeAuditLogs } from "@/lib/audit-retention";
import { assertDisposablePostgresTarget } from "./pg-safety";

const pgTarget = assertDisposablePostgresTarget(process.env.PG_DATABASE_URL);
const prisma = createPrismaClient(pgTarget.url);

const APP_ROLE = "maacash_app_test";

async function resetAuditTables() {
  await prisma.$transaction(async (tx) => {
    await openAuditRetentionWindow(tx);
    await tx.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog","PlatformAuditLog" RESTART IDENTITY`
    );
  });
}

async function ensureAppRole() {
  await prisma.$executeRawUnsafe(
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN CREATE ROLE ${APP_ROLE} NOLOGIN; END IF; END $$;`
  );
  await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`);
  await prisma.$executeRawUnsafe(
    `GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "AuditLog","PlatformAuditLog" TO ${APP_ROLE}`
  );
  await prisma.$executeRawUnsafe(`GRANT SELECT, INSERT ON "AuditRetentionRun" TO ${APP_ROLE}`);
}

/** Run one statement as the ordinary application role. */
async function asAppRole(statement: string, ...params: unknown[]): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
    await tx.$executeRawUnsafe(statement, ...params);
  });
}

async function asAppRoleQuery<T>(statement: string, ...params: unknown[]): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
    const rows = await tx.$queryRawUnsafe<T[]>(statement, ...params);
    return rows as T;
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

describe("append-only audit trail as the application role (PostgreSQL)", () => {
  beforeAll(async () => {
    await ensureAppRole();
  });

  beforeEach(async () => {
    await resetAuditTables();
  });

  afterAll(async () => {
    await resetAuditTables();
    await prisma.$disconnect();
  });

  it("refuses an application-role update of an audit row", async () => {
    const row = await auditRow();
    await expect(
      asAppRole(`UPDATE "AuditLog" SET action = 'tampered' WHERE id = $1`, row.id)
    ).rejects.toThrow(/append-only/i);
    const unchanged = await prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } });
    expect(unchanged.action).toBe("test.probe");
  });

  it("refuses an application-role delete of an audit row", async () => {
    const row = await auditRow();
    await expect(asAppRole(`DELETE FROM "AuditLog" WHERE id = $1`, row.id)).rejects.toThrow(
      /append-only/i
    );
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it("refuses an application-role truncate of the audit table", async () => {
    await auditRow();
    await expect(asAppRole(`TRUNCATE TABLE "AuditLog"`)).rejects.toThrow(/append-only/i);
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it("refuses the application role even when it sets the old retention setting itself", async () => {
    await auditRow();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
        await tx.$executeRawUnsafe(`SET LOCAL maacash.audit_retention_purge = 'on'`);
        await tx.$executeRawUnsafe(`DELETE FROM "AuditLog"`);
      })
    ).rejects.toThrow(/append-only/i);

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
        await tx.$executeRawUnsafe(`SET LOCAL maacash.audit_retention_purge = 'on'`);
        await tx.$executeRawUnsafe(`TRUNCATE TABLE "AuditLog"`);
      })
    ).rejects.toThrow(/append-only/i);
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it("protects the platform audit trail the same way", async () => {
    const row = await platformRow();
    await expect(
      asAppRole(`UPDATE "PlatformAuditLog" SET action = 'tampered' WHERE id = $1`, row.id)
    ).rejects.toThrow(/append-only/i);
    await expect(
      asAppRole(`DELETE FROM "PlatformAuditLog" WHERE id = $1`, row.id)
    ).rejects.toThrow(/append-only/i);
    await expect(asAppRole(`TRUNCATE TABLE "PlatformAuditLog"`)).rejects.toThrow(/append-only/i);
    expect(await prisma.platformAuditLog.count()).toBe(1);
  });

  it("refuses the application role through Prisma's own write path", async () => {
    const row = await auditRow();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
        await tx.auditLog.update({ where: { id: row.id }, data: { action: "tampered" } });
      })
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
        await tx.auditLog.delete({ where: { id: row.id } });
      })
    ).rejects.toThrow(/append-only/i);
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

  it("lets the maintenance role delete and keeps the setting itself powerless", async () => {
    await auditRow("retention.one");
    await auditRow("retention.two");

    await prisma.$transaction(async (tx) => {
      await openAuditRetentionWindow(tx);
      await tx.auditLog.deleteMany({});
    });
    expect(await prisma.auditLog.count()).toBe(0);

    const row = await auditRow("retention.three");
    // The maintenance authority is a role, not a transaction-local flag: a
    // later application request is refused again even if it sets the flag.
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
        await tx.$executeRawUnsafe(`SET LOCAL maacash.audit_retention_purge = 'on'`);
        await tx.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE id = $1`, row.id);
      })
    ).rejects.toThrow(/append-only/i);
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it("allows a non-superuser role that is a member of the maintenance role", async () => {
    const member = "maacash_retention_member_test";
    await prisma.$executeRawUnsafe(
      `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${member}') THEN CREATE ROLE ${member} NOLOGIN; END IF; END $$;`
    );
    await prisma.$executeRawUnsafe(`GRANT maacash_audit_maintenance TO ${member}`);
    await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${member}`);
    await prisma.$executeRawUnsafe(
      `GRANT SELECT, DELETE ON "AuditLog","PlatformAuditLog" TO ${member}`
    );

    const row = await auditRow("retention.member");
    const memberIsSuper = await prisma.$queryRawUnsafe<Array<{ super: boolean }>>(
      `SELECT rolsuper AS super FROM pg_roles WHERE rolname = '${member}'`
    );

    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${member}`);
      await tx.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE id = $1`, row.id);
    });

    expect(memberIsSuper[0].super).toBe(false);
    expect(await prisma.auditLog.count({ where: { id: row.id } })).toBe(0);
  });

  it("refuses to open the window for a role without membership", async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
        await openAuditRetentionWindow(tx);
      })
    ).rejects.toThrow(/requires membership/i);
  });

  it("refuses the purge routine for the application role", async () => {
    await auditRow();
    await expect(
      asAppRoleQuery(`SELECT maacash_purge_audit_logs(now()::timestamp(3) + interval '1 minute', 'qa')`)
    ).rejects.toThrow(/permission denied|audit purge refused/i);
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it("purges through the routine, records the run and returns the count", async () => {
    await auditRow("retention.a");
    await auditRow("retention.b");
    await platformRow();

    const removed = await prisma.$transaction(async (tx) => {
      await openAuditRetentionWindow(tx);
      return purgeAuditLogs(tx, {
        cutoff: new Date(Date.now() + 60_000),
        requestedBy: "testuser",
      });
    });

    expect(removed).toBe(3);
    expect(await prisma.auditLog.count()).toBe(0);
    expect(await prisma.platformAuditLog.count()).toBe(0);
    const run = await prisma.auditRetentionRun.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    expect(run.requestedBy).toBe("testuser");
    expect(run.rowsDeleted).toBe(3);
  });

  it("does not carry retention authority on a pooled connection", async () => {
    const before = await prisma.$queryRawUnsafe<Array<{ u: string }>>(`SELECT current_user AS u`);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
    });
    const after = await prisma.$queryRawUnsafe<Array<{ u: string }>>(`SELECT current_user AS u`);
    expect(after[0].u).toBe(before[0].u);
    expect(after[0].u).not.toBe(APP_ROLE);
  });
});
