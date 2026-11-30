/** Phase 2 Workstream F — draft policy versions have no effect until published. */

import { beforeEach, describe, expect, it } from "vitest";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";
import {
  createControlPolicyVersion,
  publishControlPolicyVersion,
  updateControlPolicyDraft,
} from "@/lib/finance/control-policy";

beforeEach(async () => {
  await cleanDatabase();
});

describe("financial-control policy drafts", () => {
  it("keeps a draft out of force until a different administrator publishes it", async () => {
    const tenant = await createTestTenant({ name: "Draft Policy", susu: true });
    const admin = await createTestAdmin({ tenantId: tenant.id });
    const publisher = await createTestAdmin({ tenantId: tenant.id });
    const draft = await createControlPolicyVersion({
      tenantId: tenant.id,
      operation: "susu.commission.reverse",
      scopeType: "tenant",
      requiredApprovals: 1,
      requireStepUp: true,
      allowSingleAdministratorException: false,
      changeReason: "Proposed second-approval rule for commission reversals",
      createdById: admin.id,
      status: "draft",
    });
    expect(draft.ok, draft.error).toBe(true);
    const row = await prisma.financialControlPolicy.findUniqueOrThrow({
      where: { id: draft.id! },
    });
    expect(row.status).toBe("draft");

    const selfPublish = await publishControlPolicyVersion({
      tenantId: tenant.id,
      policyId: draft.id!,
      publishedById: admin.id,
    });
    expect(selfPublish.ok).toBe(false);
    expect(selfPublish.error).toMatch(/different administrator/i);

    const published = await publishControlPolicyVersion({
      tenantId: tenant.id,
      policyId: draft.id!,
      publishedById: publisher.id,
    });
    expect(published.ok, published.error).toBe(true);
    const active = await prisma.financialControlPolicy.findUniqueOrThrow({
      where: { id: draft.id! },
    });
    expect(active.status).toBe("active");
    expect(active.version).toBe(draft.version);
    const audits = await prisma.auditLog.findMany({
      where: { tenantId: tenant.id },
      orderBy: { createdAt: "asc" },
    });
    expect(audits.map((audit) => audit.action)).toEqual([
      "finance.control_policy_drafted",
      "finance.control_policy_published",
    ]);
  });

  it("does not let one tenant publish another tenant's draft", async () => {
    const first = await createTestTenant({ name: "Draft Owner", susu: true });
    const second = await createTestTenant({ name: "Draft Other", susu: true });
    const admin = await createTestAdmin({ tenantId: first.id });
    const draft = await createControlPolicyVersion({
      tenantId: first.id,
      operation: "susu.commission.reverse",
      scopeType: "tenant",
      requiredApprovals: 1,
      requireStepUp: true,
      allowSingleAdministratorException: false,
      changeReason: "Draft that another business must not publish",
      createdById: admin.id,
      status: "draft",
    });
    const denied = await publishControlPolicyVersion({
      tenantId: second.id,
      policyId: draft.id!,
      publishedById: admin.id,
    });
    expect(denied.ok).toBe(false);
    expect(
      (await prisma.financialControlPolicy.findUniqueOrThrow({ where: { id: draft.id! } })).status
    ).toBe("draft");
  });

  it("edits a draft in place, audits the change, and refuses to edit a published version", async () => {
    const tenant = await createTestTenant({ name: "Draft Edit", susu: true });
    const admin = await createTestAdmin({ tenantId: tenant.id });
    const publisher = await createTestAdmin({ tenantId: tenant.id });
    const draft = await createControlPolicyVersion({
      tenantId: tenant.id,
      operation: "susu.commission.reverse",
      scopeType: "tenant",
      requiredApprovals: 0,
      requireStepUp: false,
      allowSingleAdministratorException: false,
      changeReason: "Initial draft for commission reversal control",
      createdById: admin.id,
      status: "draft",
    });
    expect(draft.ok, draft.error).toBe(true);

    const edited = await updateControlPolicyDraft({
      tenantId: tenant.id,
      policyId: draft.id!,
      updatedById: admin.id,
      riskCategory: "elevated",
      minAmountPesewa: 100,
      maxAmountPesewa: 50_000,
      requiredApprovals: 1,
      requireStepUp: true,
      allowSingleAdministratorException: false,
      changeReason: "Owner raised the proposed commission reversal limit",
    });
    expect(edited.ok, edited.error).toBe(true);
    const row = await prisma.financialControlPolicy.findUniqueOrThrow({ where: { id: draft.id! } });
    expect(row.status).toBe("draft");
    expect(row.maxAmountPesewa).toBe(50_000);
    expect(row.requiredApprovals).toBe(1);
    expect(row.requireStepUp).toBe(true);
    const audits = await prisma.auditLog.findMany({
      where: { tenantId: tenant.id },
      orderBy: { createdAt: "asc" },
      select: { action: true },
    });
    expect(audits.map((audit) => audit.action)).toEqual([
      "finance.control_policy_drafted",
      "finance.control_policy_draft_updated",
    ]);

    const published = await publishControlPolicyVersion({
      tenantId: tenant.id,
      policyId: draft.id!,
      publishedById: publisher.id,
    });
    expect(published.ok, published.error).toBe(true);
    const denied = await updateControlPolicyDraft({
      tenantId: tenant.id,
      policyId: draft.id!,
      updatedById: admin.id,
      requiredApprovals: 0,
      requireStepUp: false,
      allowSingleAdministratorException: false,
      changeReason: "Attempt to rewrite a published version",
    });
    expect(denied.ok).toBe(false);
    expect(
      (await prisma.financialControlPolicy.findUniqueOrThrow({ where: { id: draft.id! } })).requiredApprovals
    ).toBe(1);
  });
});