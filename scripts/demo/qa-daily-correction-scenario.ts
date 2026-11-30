/**
 * Additive QA scenario for the daily-account correction workflow.
 *
 * The standard QA seed creates daily accounts whose closing figures are zero,
 * so `finance.daily_account.correct` cannot be exercised with meaningful money.
 * This script adds ONE non-zero daily account to the persistent synthetic QA
 * tenant. It never resets, deletes or rewrites anything.
 *
 * Safety, in order of evaluation:
 *   1. QA_SCENARIO_CONFIRM must be QA_DAILY_CORRECTION_SCENARIO.
 *   2. NODE_ENV must not be production.
 *   3. DATABASE_URL must name a loopback/local target; known hosted providers
 *      are refused by host.
 *   4. After connecting, tenant `qa-demo-tenant` must exist with code QA-DEMO.
 *   5. The scenario row is idempotent: a second run creates nothing.
 *
 * Traceable reference: `QA-DEMO:daily-correction-scenario:qa-demo-tenant`.
 *
 * The recorded figures deliberately omit the day's commission and count the
 * cash 25.00 short, so a real correction has a real financial effect:
 *   recorded  opening 500 cash / 1,200 float, debts 150, commission 0,
 *             expenses 40, closing 610 cash / 1,200 float  -> balanced at 1,810
 *   truth     commission 25 and the cash recount to 635            -> 1,835
 */

import { createPrismaClient, databaseUrl } from "../../src/lib/prisma-client";

export const SCENARIO_CONFIRM = "QA_DAILY_CORRECTION_SCENARIO";
export const SCENARIO_REFERENCE = "QA-DEMO:daily-correction-scenario:qa-demo-tenant";
export const QA_TENANT_ID = "qa-demo-tenant";
export const QA_TENANT_CODE = "QA-DEMO";
export const SCENARIO_ACCOUNT_ID = "qa-demo-tenant-daily-scenario-001";
export const SCENARIO_BRANCH_ID = "qa-demo-tenant-branch-1";
export const SCENARIO_DATE = new Date("2026-11-20T00:00:00.000Z");

const HOSTED_PROVIDER_HOSTS = [
  "neon.tech",
  "render.com",
  "supabase.co",
  "supabase.com",
  "amazonaws.com",
  "azure.com",
  "digitalocean.com",
  "railway.app",
  "fly.dev",
  "planetscale.com",
];

export interface ScenarioResult {
  created: boolean;
  accountId: string;
  reason?: string;
  figures?: Record<string, number>;
}

function assertTarget(): void {
  if (process.env.QA_SCENARIO_CONFIRM !== SCENARIO_CONFIRM) {
    throw new Error(
      `Refusing to run: set QA_SCENARIO_CONFIRM=${SCENARIO_CONFIRM} to add the QA scenario.`
    );
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run against a production environment.");
  }
  const host = (() => {
    try {
      return new URL(databaseUrl()).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();
  if (!host) {
    // SQLite or a file target: local by construction.
    return;
  }
  if (HOSTED_PROVIDER_HOSTS.some((provider) => host.endsWith(provider))) {
    throw new Error(`Refusing to run against a hosted provider host: ${host}`);
  }
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    throw new Error(`Refusing to run against a non-loopback host: ${host}`);
  }
}

export async function runDailyCorrectionScenario(): Promise<ScenarioResult> {
  assertTarget();
  const prisma = createPrismaClient();

  try {
    const tenant = await prisma.businessTenant.findUnique({
      where: { id: QA_TENANT_ID },
      select: { id: true, code: true, name: true },
    });
    if (!tenant || tenant.code !== QA_TENANT_CODE) {
      throw new Error(
        "Tenant qa-demo-tenant (code QA-DEMO) was not found. Provision the QA business first; this script never creates it."
      );
    }

    const existing = await prisma.dailyAccount.findFirst({
      where: {
        tenantId: QA_TENANT_ID,
        locationId: SCENARIO_BRANCH_ID,
        businessDate: SCENARIO_DATE,
      },
      select: { id: true },
    });
    if (existing) {
      return {
        created: false,
        accountId: existing.id,
        reason: "The scenario daily account already exists; nothing was written.",
      };
    }

    const worker = await prisma.user.findFirst({
      where: { tenantId: QA_TENANT_ID, locationId: SCENARIO_BRANCH_ID },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });
    if (!worker) {
      throw new Error(
        "No worker is assigned to the scenario branch; seed the QA business first."
      );
    }

    const figures = {
      openingCash: 500,
      openingMomoFloat: 1200,
      debtsCollected: 150,
      commission: 0,
      totalExpenses: 40,
      closingCash: 610,
      closingMomoFloat: 1200,
    };

    const account = await prisma.$transaction(async (tx) => {
      const row = await tx.dailyAccount.create({
        data: {
          id: SCENARIO_ACCOUNT_ID,
          tenantId: QA_TENANT_ID,
          locationId: SCENARIO_BRANCH_ID,
          workerId: worker.id,
          businessDate: SCENARIO_DATE,
          ...figures,
          calculatedDifference: 0,
          differenceStatus: "balanced",
          ledgerMode: "aggregate",
          openingBalanceSource: "manual",
          status: "reviewed",
          submittedAt: new Date("2026-11-20T18:00:00.000Z"),
          reviewedAt: new Date("2026-11-20T19:00:00.000Z"),
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          tenantId: QA_TENANT_ID,
          branchId: SCENARIO_BRANCH_ID,
          userId: worker.id,
          action: "qa.scenario.daily_correction_created",
          entityType: "dailyAccount",
          entityId: row.id,
          details: JSON.stringify({
            scenarioReference: SCENARIO_REFERENCE,
            reason:
              "Additive QA scenario: the day's commission is unrecorded and the cash count is 25.00 short, so a real correction has a real financial effect.",
            figures,
          }),
        },
      });
      return row;
    });

    return { created: true, accountId: account.id, figures };
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectRun = (process.argv[1] ?? "")
  .replace(/\\/g, "/")
  .endsWith("qa-daily-correction-scenario.ts");

if (isDirectRun) {
  runDailyCorrectionScenario()
    .then((result) => {
      console.log(JSON.stringify({ scenario: SCENARIO_REFERENCE, ...result }, null, 2));
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
