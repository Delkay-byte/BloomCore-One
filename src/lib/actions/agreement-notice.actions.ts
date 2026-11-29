"use server";

import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  getAdminSession,
  getCustomerSession,
  getMomoSession,
  getSusuSession,
} from "@/lib/auth";
import { createAuditLog } from "@/lib/audit";
import { getMyOnboardingNotice } from "@/lib/actions/onboarding-notice.actions";
import {
  AGREEMENT_CATALOGUE,
  REQUIRED_AGREEMENT_TYPES,
} from "@/lib/risk-intelligence/agreements";
import { CUSTOMER_PRIVACY_NOTICE } from "@/lib/legal/customer-privacy-notice";
import { resolveBranchScope } from "@/lib/branch";

export type AgreementNoticeStatus = "action_required" | "pending" | "current";

export interface AgreementNotice {
  id: string;
  scope: "business_agreements" | "employee_notice" | "customer_notice";
  title: string;
  version: string;
  status: AgreementNoticeStatus;
  detail: string;
  href: string;
  actionLabel: string;
}

function note(value: Omit<AgreementNotice, "id"> & { id?: string }): AgreementNotice {
  return { ...value, id: value.id ?? value.scope };
}

async function ownerNotices(tenantId: string): Promise<AgreementNotice[]> {
  const rows = await db.participationAgreement.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    select: { type: true, version: true, state: true, acceptedAt: true },
  });
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (!latest.has(row.type)) latest.set(row.type, row);
  }
  const required = REQUIRED_AGREEMENT_TYPES.map((type) => {
    const catalogue = AGREEMENT_CATALOGUE.find((entry) => entry.type === type)!;
    return { type, catalogue, row: latest.get(type) ?? null };
  });

  let outstanding = 0;
  let awaitingCountersignature = 0;
  let executed = 0;
  for (const item of required) {
    const state = item.row?.state ?? "not_started";
    // A recorded execution only satisfies the current catalogue version. When
    // the controlled instrument is reissued, the old row stays as evidence but
    // the owner must review and sign the new version.
    const stale = Boolean(item.row && item.row.version !== item.catalogue.version);
    if (stale || state === "not_started" || state === "draft" || state === "presented") {
      outstanding += 1;
    } else if (state === "accepted" || state === "awaiting_countersignature") {
      awaitingCountersignature += 1;
    } else if (state === "executed" || state === "active") {
      executed += 1;
    } else {
      // superseded, terminated or any state the catalogue does not recognise
      // still needs a current agreement.
      outstanding += 1;
    }
  }

  const version =
    required.map((item) => item.catalogue.version).filter(Boolean).join(" / ") || "—";

  if (outstanding > 0) {
    return [
      note({
        scope: "business_agreements",
        title: "Business agreements",
        version,
        status: "action_required",
        detail: outstanding + " of " + required.length + " required agreements still need your review and signature.",
        href: "/admin/agreements",
        actionLabel: "Review agreements",
      }),
    ];
  }
  if (awaitingCountersignature > 0) {
    return [
      note({
        scope: "business_agreements",
        title: "Business agreements",
        version,
        status: "pending",
        detail: awaitingCountersignature + " agreement(s) accepted; awaiting BloomCore countersignature.",
        href: "/admin/agreements",
        actionLabel: "View status",
      }),
    ];
  }
  if (executed > 0) {
    return [
      note({
        scope: "business_agreements",
        title: "Business agreements",
        version,
        status: "current",
        detail: "All required business agreements are executed and current.",
        href: "/admin/agreements",
        actionLabel: "View agreements",
      }),
    ];
  }
  return [];
}

async function agentNotice(role: "worker" | "collector"): Promise<AgreementNotice[]> {
  const result = await getMyOnboardingNotice();
  if (!result.success || !result.data) return [];
  const view = result.data;
  const href = role === "collector" ? "/collector/privacy-notice" : "/worker/privacy-notice";
  return [
    note({
      scope: "employee_notice",
      title: view.title,
      version: view.version,
      status: view.acknowledged ? "current" : "action_required",
      detail: view.acknowledged
        ? "Acknowledged on " + (view.acknowledgedAt ? new Date(view.acknowledgedAt).toLocaleDateString("en-GB") : "record") + "."
        : "Read the current notice and record your acknowledgement.",
      href,
      actionLabel: view.acknowledged ? "View notice" : "Read and acknowledge",
    }),
  ];
}

async function customerNotices(customerId: string, tenantId: string): Promise<AgreementNotice[]> {
  const acceptance = await db.customerPrivacyNoticeAcceptance.findFirst({
    where: { customerId, tenantId, noticeVersion: CUSTOMER_PRIVACY_NOTICE.version },
    select: { acceptedAt: true },
  });
  return [
    note({
      scope: "customer_notice",
      title: CUSTOMER_PRIVACY_NOTICE.title,
      version: CUSTOMER_PRIVACY_NOTICE.version,
      status: acceptance ? "current" : "action_required",
      detail: acceptance
        ? "Received on " + acceptance.acceptedAt.toLocaleDateString("en-GB") + "."
        : "Read the current privacy notice and confirm that you have received it.",
      href: "/customer/privacy-notice",
      actionLabel: acceptance ? "View notice" : "Read notice",
    }),
  ];
}

/**
 * Role-appropriate agreement/notice state for the signed-in dashboard.
 * The role comes from verified module sessions, never from the browser.
 */
export async function getMyAgreementNotices(): Promise<AgreementNotice[]> {
  const admin = await getAdminSession();
  if (admin?.role === "admin" && admin.tenantId && admin.userId) {
    // A branch manager also holds an admin-role account, but the company-wide
    // agreement workspace is closed to them. Showing an owner notice here
    // would send them to a page that redirects away, so only a company-wide
    // administrator receives the business-agreement strip.
    const scope = await resolveBranchScope({
      tenantId: admin.tenantId,
      userId: admin.userId,
      role: admin.role,
    });
    if (scope.kind === "all") return ownerNotices(admin.tenantId);
    return [];
  }

  const momo = await getMomoSession();
  if (momo && momo.role !== "admin" && momo.role !== "customer" && momo.tenantId) {
    return agentNotice("worker");
  }
  const susu = await getSusuSession();
  if (susu && susu.role !== "admin" && susu.role !== "customer" && susu.tenantId) {
    return agentNotice("collector");
  }

  const customer = await getCustomerSession();
  if (customer?.role === "customer" && customer.tenantId) {
    return customerNotices(customer.userId, customer.tenantId);
  }
  return [];
}

const acceptSchema = z.object({
  version: z.string().min(1),
  confirmed: z.boolean().refine((value) => value === true, {
    message: "You must confirm that you have received the notice.",
  }),
});

/** Record the customer's explicit acknowledgement of the current notice. */
export async function acceptCustomerPrivacyNotice(input: unknown): Promise<{
  success: boolean;
  error?: string;
}> {
  const parsed = acceptSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid acknowledgement." };
  }
  const session = await getCustomerSession();
  if (!session?.userId || session.role !== "customer" || !session.tenantId) {
    return { success: false, error: "Not authenticated." };
  }
  if (parsed.data.version !== CUSTOMER_PRIVACY_NOTICE.version) {
    return { success: false, error: "The notice changed. Read the current version again." };
  }
  const customer = await db.customer.findFirst({
    where: {
      id: session.userId,
      tenantId: session.tenantId,
      status: "active",
      portalEnabled: true,
    },
    select: { id: true },
  });
  if (!customer) return { success: false, error: "Customer account not found." };

  const requestHeaders = await headers();
  const forwarded = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const agent = requestHeaders.get("user-agent") ?? "";
  const hash = (value: string) =>
    value ? createHash("sha256").update(value, "utf8").digest("hex") : null;

  await db.customerPrivacyNoticeAcceptance.upsert({
    where: {
      customerId_noticeVersion: {
        customerId: customer.id,
        noticeVersion: CUSTOMER_PRIVACY_NOTICE.version,
      },
    },
    update: {
      noticeTitle: CUSTOMER_PRIVACY_NOTICE.title,
      documentPath: CUSTOMER_PRIVACY_NOTICE.path,
      documentSha256: CUSTOMER_PRIVACY_NOTICE.sha256,
      acceptedAt: new Date(),
      ipHash: hash(forwarded),
      userAgentHash: hash(agent),
    },
    create: {
      tenantId: session.tenantId,
      customerId: customer.id,
      noticeVersion: CUSTOMER_PRIVACY_NOTICE.version,
      noticeTitle: CUSTOMER_PRIVACY_NOTICE.title,
      documentPath: CUSTOMER_PRIVACY_NOTICE.path,
      documentSha256: CUSTOMER_PRIVACY_NOTICE.sha256,
      ipHash: hash(forwarded),
      userAgentHash: hash(agent),
    },
  });

  await createAuditLog({
    userId: customer.id,
    tenantId: session.tenantId,
    action: "customer.privacy_notice_acknowledged",
    entityType: "CustomerPrivacyNoticeAcceptance",
    entityId: customer.id + ":" + CUSTOMER_PRIVACY_NOTICE.version,
    details: {
      version: CUSTOMER_PRIVACY_NOTICE.version,
      noticeTitle: CUSTOMER_PRIVACY_NOTICE.title,
      documentPath: CUSTOMER_PRIVACY_NOTICE.path,
      documentSha256: CUSTOMER_PRIVACY_NOTICE.sha256,
      statement: CUSTOMER_PRIVACY_NOTICE.statement,
    },
  });

  revalidatePath("/customer/dashboard");
  revalidatePath("/customer/privacy-notice");
  return { success: true };
}
