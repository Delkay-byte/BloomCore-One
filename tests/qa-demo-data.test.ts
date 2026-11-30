import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaClient, databaseUrl } from "@/lib/prisma-client";
import {
  QA_CONFIRM,
  QA_TENANT_CODE,
  QA_TENANT_ID,
  QA_TENANT_NAME,
  assertGenerationAllowed,
  planFor,
  removeQaTenant,
  runQaGenerator,
} from "../scripts/demo/generate-qa-data";

const prisma = createPrismaClient();
const env = {
  QA_DEMO_CONFIRM: QA_CONFIRM,
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl(),
};

describe("QA demonstration data generator", () => {
  beforeAll(async () => {
    await prisma.businessTenant.deleteMany({ where: { id: "qa-other-tenant" } });
    await removeQaTenant(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("refuses to run without the explicit confirmation", () => {
    expect(() => assertGenerationAllowed({ ...env, QA_DEMO_CONFIRM: undefined })).toThrow(
      /QA_DEMO_CONFIRM/
    );
  });

  it("refuses production and hosted providers", () => {
    expect(() => assertGenerationAllowed({ ...env, NODE_ENV: "production" })).toThrow(/production/);
    expect(() =>
      assertGenerationAllowed({
        ...env,
        DATABASE_URL: "postgresql://user:pass@ep-cool-1.eu-central-1.aws.neon.tech/neondb",
      })
    ).toThrow(/hosted provider/);
    expect(() =>
      assertGenerationAllowed({
        ...env,
        DATABASE_URL: "postgresql://user:pass@10.0.0.5:5432/maacash",
      })
    ).toThrow(/loopback/);
  });

  it("does nothing on a dry run", async () => {
    const summary = await runQaGenerator({ client: prisma, env, profile: "standard" });
    expect(summary.created).toBe(false);
    expect(await prisma.businessTenant.count({ where: { id: QA_TENANT_ID } })).toBe(0);
    expect(await prisma.contribution.count({ where: { tenantId: QA_TENANT_ID } })).toBe(0);
  });

  it("creates the volume contract, the states and the derived totals", async () => {
    await prisma.businessTenant.upsert({
      where: { id: "qa-other-tenant" },
      update: {},
      create: { id: "qa-other-tenant", code: "OTHER-TENANT", name: "Other Tenant", status: "ACTIVE" },
    });

    const summary = await runQaGenerator({ client: prisma, env, profile: "standard", apply: true });
    expect(summary.created).toBe(true);

    const plan = planFor("standard");
    const tenant = await prisma.businessTenant.findUniqueOrThrow({ where: { id: QA_TENANT_ID } });
    expect(tenant.code).toBe(QA_TENANT_CODE);
    expect(tenant.name).toBe(QA_TENANT_NAME);
    expect(tenant.subscriptionExemptionKind).toBe("internal_demonstration");

    expect(await prisma.location.count({ where: { tenantId: QA_TENANT_ID } })).toBe(plan.branches);
    expect(await prisma.customer.count({ where: { tenantId: QA_TENANT_ID } })).toBe(plan.customers);
    expect(
      await prisma.contribution.count({ where: { tenantId: QA_TENANT_ID, reversalOfId: null } })
    ).toBeGreaterThanOrEqual(500);
    expect(await prisma.withdrawal.count({ where: { tenantId: QA_TENANT_ID } })).toBe(
      plan.withdrawals
    );
    expect(await prisma.customerDispute.count({ where: { tenantId: QA_TENANT_ID } })).toBe(10);
    expect(await prisma.remittanceDiscrepancy.count({ where: { tenantId: QA_TENANT_ID } })).toBe(15);
    expect(await prisma.collectorRemittance.count({ where: { tenantId: QA_TENANT_ID } })).toBe(
      plan.remittances
    );
    expect(await prisma.auditLog.count({ where: { tenantId: QA_TENANT_ID } })).toBeGreaterThanOrEqual(
      900
    );

    const approvalStates = await prisma.financialApproval.groupBy({
      by: ["status"],
      where: { tenantId: QA_TENANT_ID },
      _count: { _all: true },
    });
    expect(approvalStates.map((row) => row.status).sort()).toEqual(
      ["consumed", "expired", "pending", "rejected"]
    );

    const disputeStates = await prisma.customerDispute.groupBy({
      by: ["status"],
      where: { tenantId: QA_TENANT_ID },
      _count: { _all: true },
    });
    expect(disputeStates.length).toBeGreaterThanOrEqual(4);

    // Derived totals: every cedi paid out is covered by a collected cedi, and
    // the ledger never goes negative by construction.
    const collected = await prisma.contribution.aggregate({
      where: { tenantId: QA_TENANT_ID, reversalOfId: null },
      _sum: { amount: true },
    });
    const paid = await prisma.withdrawal.aggregate({
      where: { tenantId: QA_TENANT_ID, status: "completed" },
      _sum: { netAmount: true },
    });
    expect(Number(collected._sum.amount ?? 0)).toBeGreaterThan(Number(paid._sum.netAmount ?? 0));

    // Every row written belongs to the synthetic tenant, and the other tenant
    // was not touched.
    const foreign = await prisma.customer.count({ where: { tenantId: "qa-other-tenant" } });
    expect(foreign).toBe(0);
  });

  it("is idempotent: a second apply changes nothing", async () => {
    const before = await prisma.contribution.count({ where: { tenantId: QA_TENANT_ID } });
    const second = await runQaGenerator({ client: prisma, env, profile: "standard", apply: true });
    expect(second.created).toBe(false);
    expect(await prisma.contribution.count({ where: { tenantId: QA_TENANT_ID } })).toBe(before);
  });

  it("resets only the synthetic tenant", async () => {
    const summary = await runQaGenerator({
      client: prisma,
      env,
      profile: "standard",
      apply: true,
      reset: true,
    });
    expect(summary.created).toBe(true);
    expect(await prisma.businessTenant.count({ where: { id: "qa-other-tenant" } })).toBe(1);
    expect(await prisma.businessTenant.count({ where: { id: QA_TENANT_ID } })).toBe(1);
    await prisma.businessTenant.deleteMany({ where: { id: "qa-other-tenant" } });
  });
});