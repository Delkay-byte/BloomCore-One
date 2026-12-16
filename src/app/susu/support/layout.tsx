import AdminWorkspaceShell from "@/components/AdminWorkspaceShell";
import RoleAwareShell from "@/components/nav/RoleAwareShell";
import { requireSupportIdentity } from "@/lib/support-access";
import { evaluateZeliAccess, getZeliEntitlement } from "@/lib/zeli/entitlements";
import { getZeliAvailability } from "@/lib/zeli/availability";

export const dynamic = "force-dynamic";

/**
 * Support is available to every Susu staff member. Administrators keep the
 * administration shell so support sits beside the operational pages; collectors
 * and office staff get a small standalone header instead of an administration
 * navigation they cannot use.
 */
export default async function SusuSupportLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await requireSupportIdentity();

  if (ctx.role === "admin") {
    const [entitlement, availability] = await Promise.all([
      getZeliEntitlement(ctx.tenantId),
      getZeliAvailability(),
    ]);
    const analytics = evaluateZeliAccess({ role: ctx.role, entitlement });
    return (
      <AdminWorkspaceShell
        tenantName={ctx.tenantName}
        momoEnabled={ctx.momoEnabled}
        susuEnabled={ctx.susuEnabled}
        analytics={Boolean(analytics?.allowed)}
        zeliEnabled={availability.enabled}
      >
        {children}
      </AdminWorkspaceShell>
    );
  }

  // Collectors and workers keep their own persistent role shell and bottom
  // navigation here; support must not be a place where navigation disappears.
  return <RoleAwareShell>{children}</RoleAwareShell>;
}