import AdminWorkspaceShell from "@/components/AdminWorkspaceShell";
import WorkerShell from "@/app/worker/(workspace)/WorkerShell";
import CollectorShell from "@/app/collector/(workspace)/CollectorShell";
import CustomerShell from "@/app/customer/(portal)/CustomerShell";
import PlatformShell from "@/app/platform/PlatformShell";
import { getCustomerSession } from "@/lib/auth";
import { getTenantContext } from "@/lib/tenant";
import { getPlatformAdminOrNull } from "@/lib/platform-auth";
import { getZeliAvailability } from "@/lib/zeli/availability";
import { evaluateZeliAccess, getZeliEntitlement } from "@/lib/zeli/entitlements";

/**
 * Shared shell for authenticated destinations that live outside a role route
 * group (/zeli, /susu/support). It resolves the current role from the tab's
 * session and renders that role's one persistent application shell, so no page
 * has to decide whether to show bottom navigation.
 */
export default async function RoleAwareShell({ children }: { children: React.ReactNode }) {
  const platform = await getPlatformAdminOrNull();
  if (platform) return <PlatformShell session={platform}>{children}</PlatformShell>;

  for (const moduleName of ["admin", "momo", "susu", "customer"] as const) {
    const ctx = await getTenantContext(moduleName);
    if (!ctx) continue;
    const zeliEnabled = (await getZeliAvailability()).enabled;
    const bothModules = ctx.momoEnabled && ctx.susuEnabled;

    if (ctx.role === "admin") {
      const entitlement = await getZeliEntitlement(ctx.tenantId);
      const analytics = Boolean(evaluateZeliAccess({ role: ctx.role, entitlement })?.allowed);
      return (
        <AdminWorkspaceShell
          tenantName={ctx.tenantName}
          momoEnabled={ctx.momoEnabled}
          susuEnabled={ctx.susuEnabled}
          analytics={analytics}
          zeliEnabled={zeliEnabled}
        >
          {children}
        </AdminWorkspaceShell>
      );
    }
    if (ctx.role === "worker") {
      return (
        <WorkerShell tenantName={ctx.tenantName} zeliEnabled={zeliEnabled} bothModules={bothModules}>
          {children}
        </WorkerShell>
      );
    }
    if (ctx.role === "collector") {
      return (
        <CollectorShell
          tenantName={ctx.tenantName}
          zeliEnabled={zeliEnabled}
          bothModules={bothModules}
        >
          {children}
        </CollectorShell>
      );
    }
    if (ctx.role === "customer") {
      const session = await getCustomerSession();
      return (
        <CustomerShell fullName={session?.fullName ?? "Customer"} tenantName={ctx.tenantName}>
          {children}
        </CustomerShell>
      );
    }
  }

  return <>{children}</>;
}
