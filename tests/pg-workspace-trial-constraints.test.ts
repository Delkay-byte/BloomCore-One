/**
 * PostgreSQL constraints for the workspace trial.
 *
 * The ordinary trial is exactly 14 days, one per tenant, and a converted trial
 * must record when it converted. Reminder identities are constrained so an
 * invalid channel or a non-tenant in-app recipient cannot be stored.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, cleanDatabase, createTestTenant } from "./setup";

async function fixture() {
  const tenant = await createTestTenant({ momo: true, susu: false, subscription: false });
  const plan = await prisma.zeliPlan.create({
    data: {
      code: `pg-trial-${Math.random().toString(36).slice(2, 8)}`,
      name: "Starter", billingInterval: "month", price: 9900, currency: "GHS", status: "active",
    },
  });
  return { tenant, plan };
}

function trialSql(input: {
  id: string; tenantId: string; planId: string; planCode: string;
  status?: string; standardKey?: string | null; start?: string; end?: string;
  convertedAt?: string | null;
}) {
  return `INSERT INTO "WorkspaceTrial"
    ("id","tenantId","planId","planCode","status","standardKey","startedAt","expiresAt","convertedAt","createdAt","updatedAt")
    VALUES ('${input.id}','${input.tenantId}','${input.planId}','${input.planCode}',
      '${input.status ?? "active"}',${input.standardKey === null || input.standardKey === undefined ? "NULL" : `'${input.standardKey}'`},
      ${input.start ?? "NULL"},${input.end ?? "NULL"},${input.convertedAt ?? "NULL"},
      CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`;
}

const START = "TIMESTAMP '2026-01-01 00:00:00'";

beforeEach(async () => {
  await cleanDatabase();
});

describe("WorkspaceTrial database constraints", () => {
  it("accepts exactly 14 days for the ordinary trial and rejects 13", async () => {
    const { tenant, plan } = await fixture();
    await prisma.$executeRawUnsafe(trialSql({
      id: "pg-standard-ok", tenantId: tenant.id, planId: plan.id, planCode: plan.code,
      standardKey: "standard", start: START, end: `${START} + interval '14 days'`,
    }));
    await expect(prisma.$executeRawUnsafe(trialSql({
      id: "pg-standard-short", tenantId: tenant.id, planId: plan.id, planCode: plan.code,
      standardKey: "standard", start: START, end: `${START} + interval '13 days'`,
    }))).rejects.toThrow();
  });

  it("forbids a second ordinary trial but allows a privileged extra one", async () => {
    const { tenant, plan } = await fixture();
    await prisma.$executeRawUnsafe(trialSql({
      id: "pg-standard-1", tenantId: tenant.id, planId: plan.id, planCode: plan.code,
      standardKey: "standard", start: START, end: `${START} + interval '14 days'`,
    }));
    await expect(prisma.$executeRawUnsafe(trialSql({
      id: "pg-standard-2", tenantId: tenant.id, planId: plan.id, planCode: plan.code,
      standardKey: "standard", start: START, end: `${START} + interval '14 days'`,
    }))).rejects.toThrow();

    for (const id of ["pg-extra-1", "pg-extra-2"]) {
      await prisma.$executeRawUnsafe(trialSql({
        id, tenantId: tenant.id, planId: plan.id, planCode: plan.code,
        standardKey: null, start: START, end: `${START} + interval '20 days'`,
      }));
    }
    expect(await prisma.workspaceTrial.count({ where: { tenantId: tenant.id, standardKey: null } })).toBe(2);
  });

  it("requires a conversion timestamp on a converted trial", async () => {
    const { tenant, plan } = await fixture();
    await expect(prisma.$executeRawUnsafe(trialSql({
      id: "pg-converted-missing", tenantId: tenant.id, planId: plan.id, planCode: plan.code,
      status: "converted", standardKey: null, start: START, end: `${START} + interval '14 days'`,
    }))).rejects.toThrow();
  });

  it("rejects an unknown reminder channel and a non-tenant in-app recipient", async () => {
    const { tenant, plan } = await fixture();
    await prisma.$executeRawUnsafe(trialSql({
      id: "pg-reminder-parent", tenantId: tenant.id, planId: plan.id, planCode: plan.code,
      standardKey: null, start: START, end: `${START} + interval '14 days'`,
    }));
    const reminder = (id: string, channel: string, recipient: string) =>
      `INSERT INTO "WorkspaceTrialReminder"
       ("id","trialId","event","recipientKey","channel","status","attempts","scheduledFor","createdAt","updatedAt")
       VALUES ('${id}','pg-reminder-parent','trial_3d','${recipient}','${channel}','pending',0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`;
    await expect(prisma.$executeRawUnsafe(reminder("pg-invalid-channel", "sms", "tenant"))).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(reminder("pg-invalid-recipient", "in_app", "someone"))).rejects.toThrow();
    await prisma.$executeRawUnsafe(reminder("pg-valid-reminder", "in_app", "tenant"));
  });
});
