"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  Building2,
  Inbox,
  CreditCard,
  FileClock,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  MoreHorizontal,
  Settings,
  ShieldCheck,
  Sparkles,
  UserPlus,
  X,
} from "lucide-react";
import { platformLogout } from "@/lib/actions/platform.actions";
import { clearTabSession } from "@/lib/security/tab-session-client";
import { isRedirectError } from "@/lib/errors";
import type { PlatformSession } from "@/lib/platform-auth";
import { BrandLockup } from "@/components/brand/Brand";
import BloomCoreAttribution from "@/components/brand/BloomCoreAttribution";
import BackLink from "@/components/nav/BackLink";
import BottomNav from "@/components/nav/BottomNav";

const navItems = [
  { href: "/platform/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/platform/tenants", label: "Businesses", icon: Building2 },
  { href: "/platform/tenants/new", label: "Enroll Business", icon: UserPlus },
  { href: "/platform/enquiries", label: "Demo & Enquiries", icon: Inbox },
  { href: "/platform/support", label: "Support Queue", icon: LifeBuoy },
  { href: "/platform/billing", label: "Billing", icon: CreditCard },
  { href: "/platform/zeli", label: "Zeli", icon: Sparkles },
  { href: "/platform/risk-access", label: "Risk Access", icon: ShieldCheck },
  { href: "/platform/audit", label: "Activity History", icon: FileClock },
  { href: "/platform/recovery", label: "Account Recovery", icon: LifeBuoy },
  { href: "/platform/settings", label: "Platform Settings", icon: Settings },
];

export default function PlatformShell({
  session,
  children,
}: {
  session: PlatformSession;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  function isActive(href: string) {
    if (href === "/platform/tenants") {
      return pathname === "/platform/tenants" || /^\/platform\/tenants\/[^/]+$/.test(pathname);
    }
    if (href === "/platform/dashboard") return pathname === href;
    return pathname === href || pathname.startsWith(href + "/");
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const result = await platformLogout();
      await clearTabSession();
      window.location.assign(result.redirectTo ?? "/platform/login");
    } catch (err) {
      if (isRedirectError(err)) throw err;
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col app-has-bottom-nav">
      {/* Mobile header */}
      <div className="md:hidden sticky top-0 z-30 bg-brand-900 border-b border-brand-800 px-4 py-2.5 flex items-center justify-between gap-2">
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="inline-flex h-11 w-11 items-center justify-center rounded-control text-brand-200 hover:bg-brand-800 hover:text-white"
          aria-expanded={sidebarOpen}
          aria-controls="platform-navigation"
          aria-label={sidebarOpen ? "Close navigation" : "Open navigation"}
        >
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <span className="text-sm font-medium text-white">MaaCash · Platform Admin</span>
        <span className="text-xs text-brand-300 truncate max-w-[6.5rem]">{session.fullName}</span>
      </div>

      {/* Mobile overlay */}
      {sidebarOpen && (
        <button
          type="button"
          className="fixed inset-0 bg-slate-950/50 z-40 md:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close navigation"
        />
      )}

      {/* Sidebar — deliberately darker and quieter than the tenant shell so the
          platform control plane reads as a distinct, privileged surface. */}
      <aside
        id="platform-navigation"
        className={`focus-on-dark fixed left-0 top-0 h-full w-64 bg-brand-950 z-50 flex flex-col transform transition-transform md:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="p-6 border-b border-brand-900 flex-none relative">
          <BrandLockup size={36} tone="dark" />
          <p className="text-brand-400 text-xs mt-3 uppercase tracking-wider">
            Platform Administration
          </p>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="absolute right-3 top-3 inline-flex h-11 w-11 items-center justify-center rounded-full text-brand-200 hover:bg-brand-900 hover:text-white md:hidden"
            aria-label="Close navigation"
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        <nav className="sidebar-nav p-3 flex-1 overflow-y-auto" aria-label="Primary">
          {navItems.map((item) => {
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setSidebarOpen(false)}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 px-3 py-2 rounded-lg mb-0.5 text-sm font-medium transition-colors ${
                  active
                    ? "bg-brand-800 text-white shadow-inner"
                    : "text-brand-300 hover:bg-brand-900 hover:text-white"
                }`}
              >
                <item.icon
                  size={17}
                  aria-hidden
                  className={active ? "text-gold-400" : "text-brand-500"}
                />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="p-3 border-t border-brand-900 flex-none">
          <div className="px-3 pb-2">
            <p className="text-xs text-brand-400">Signed in as</p>
            <p className="text-sm text-white font-medium truncate">{session.email}</p>
          </div>
          <button
            onClick={handleSignOut}
            disabled={signingOut}
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-brand-300 hover:bg-red-900/40 hover:text-red-300 w-full transition-colors"
          >
            <LogOut size={17} aria-hidden />
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main className="md:ml-64 flex-1">
        <div className="p-4 md:p-8 max-w-7xl mx-auto">
          <div className="mb-4">
            <BackLink
              href="/platform/dashboard"
              hiddenPaths={[
                "/platform/dashboard",
                "/platform/tenants",
                "/platform/enquiries",
                "/platform/billing",
              ]}
            />
          </div>
          {children}
        </div>
      </main>

      {/* Footer */}
      <footer className="md:ml-64 border-t border-slate-200 bg-white">
        <div className="p-4 text-center">
          <p className="text-xs text-slate-400">MaaCash · Platform Administration</p>
          <BloomCoreAttribution className="mt-1 text-slate-400" />
        </div>
      </footer>

      <BottomNav
        items={[
          { href: "/platform/dashboard", label: "Overview", icon: LayoutDashboard, exact: true },
          { href: "/platform/tenants", label: "Businesses", icon: Building2 },
          { href: "/platform/enquiries", label: "Enquiries", icon: Inbox },
          { href: "/platform/billing", label: "Billing", icon: CreditCard },
          {
            kind: "button",
            label: "More",
            icon: MoreHorizontal,
            onClick: () => setSidebarOpen(true),
            expanded: sidebarOpen,
            controls: "platform-navigation",
          },
        ]}
      />
    </div>
  );
}
