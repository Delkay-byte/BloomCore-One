import { redirect } from "next/navigation";
import { requireTenantAdmin } from "@/lib/tenant";
import { isCompanyWideAdmin } from "@/lib/branch";
import { evaluateZeliAccess, getZeliEntitlement } from "@/lib/zeli/entitlements";
import { getZeliAvailability } from "@/lib/zeli/availability";
import { hasActivePrivacyAccess } from "@/lib/risk-intelligence/privacy-access";
import AdminWorkspaceShell from "@/components/AdminWorkspaceShell";

/**
 * Administration workspace layout.
 *
 * Entitlement, analytics access and Zeli availability are resolved from the
 * administrator's verified server session. The client shell only renders what
 * the server authorised; every page and action re-checks independently.
 */
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await requireTenantAdmin();
  // A branch manager holds an admin-role account for Susu scoping only. The
  // company-wide workspace (billing, settings, platform-wide data) is closed
  // to them; they work through /susu/admin with branch scope enforced.
  if (!(await isCompanyWideAdmin(ctx))) redirect("/susu/admin/branches");
  const [entitlement, availability, privacyReview] = await Promise.all([
    getZeliEntitlement(ctx.tenantId),
    getZeliAvailability(),
    hasActivePrivacyAccess(ctx.userId),
  ]);
  const analytics = evaluateZeliAccess({ role: ctx.role, entitlement });

  return (
    <AdminWorkspaceShell
      tenantName={ctx.tenantName}
      momoEnabled={ctx.momoEnabled}
      susuEnabled={ctx.susuEnabled}
      analytics={Boolean(analytics?.allowed)}
      zeliEnabled={availability.enabled}
      privacyReview={privacyReview}
    >
      {children}
    </AdminWorkspaceShell>
  );
}
