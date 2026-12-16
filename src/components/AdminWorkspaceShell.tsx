"use client";

import { BookText, ClipboardList, LayoutDashboard, Wallet } from "lucide-react";
import AppShell, { type NavItem } from "@/components/AppShell";
import { navSections, type NavSection } from "@/lib/admin-nav";

/**
 * Shared administration shell for both `/admin/*` and `/susu/admin/*`.
 *
 * Module navigation comes from server-resolved tenant entitlement props, so the
 * first frame is correct without a client `/api/auth/me` call. Every page and
 * server action still performs its own authorisation.
 *
 * Phones get a compact bottom bar with the administrator's primary
 * destinations for the modules this business is entitled to; More opens the
 * full sectioned sidebar.
 */
export default function AdminWorkspaceShell({
  children,
  tenantName,
  momoEnabled,
  susuEnabled,
  analytics,
  zeliEnabled,
}: {
  children: React.ReactNode;
  tenantName: string | null;
  momoEnabled: boolean;
  susuEnabled: boolean;
  analytics: boolean;
  zeliEnabled: boolean;
}) {
  function visibleSections(): NavSection[] {
    return navSections
      .filter((section) => {
        if (section.title === "MoMo") return momoEnabled;
        if (section.title === "Susu") return susuEnabled;
        return true;
      })
      .map((section) => ({
        ...section,
        items: section.items.filter(
          (item) =>
            (item.href !== "/admin/zeli-analytics" || analytics) &&
            (item.href !== "/zeli" || zeliEnabled)
        ),
      }))
      .filter((section) => section.items.length > 0);
  }

  function primaryMobileLinks(): NavItem[] {
    const links: NavItem[] = [
      { href: "/admin/dashboard", label: "Home", icon: LayoutDashboard },
    ];
    if (momoEnabled) {
      links.push({ href: "/admin/ledger", label: "Transactions", icon: BookText });
    }
    if (susuEnabled) {
      links.push({ href: "/susu/admin", label: "Susu", icon: Wallet });
    }
    links.push({ href: "/admin/reports", label: "Reports", icon: ClipboardList });
    return links;
  }

  return (
    <AppShell
      sections={visibleSections()}
      subtitle="Business Management"
      tenantName={tenantName}
      primaryLinks={primaryMobileLinks()}
    >
      {children}
    </AppShell>
  );
}
