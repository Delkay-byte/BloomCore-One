"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ClipboardCheck,
  LayoutDashboard,
  LifeBuoy,
  MoreHorizontal,
  Settings,
  Sparkles,
} from "lucide-react";
import ConfirmSignOutButton from "@/components/ConfirmSignOutButton";
import WorkspaceSwitcher from "@/components/WorkspaceSwitcher";
import { AppBrand } from "@/components/brand/AppBrand";
import BloomCoreAttribution from "@/components/brand/BloomCoreAttribution";
import BackLink from "@/components/nav/BackLink";
import BottomNav from "@/components/nav/BottomNav";
import MobileNavSheet from "@/components/nav/MobileNavSheet";

/**
 * Susu collector shell. Identity and business name arrive as server-resolved
 * props, so the shell never depends on a client `/api/auth/me` round-trip.
 *
 * Navigation: phones use the fixed bottom bar with the collector's primary
 * destinations plus More; larger screens use the top navigation. The account
 * menu remains available at every size.
 */
export default function CollectorShell({
  children,
  tenantName,
  zeliEnabled,
  bothModules,
}: {
  children: React.ReactNode;
  tenantName: string | null;
  zeliEnabled: boolean;
  bothModules: boolean;
}) {
  const pathname = usePathname();
  const [showMenu, setShowMenu] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!showMenu) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setShowMenu(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [showMenu]);

  const desktopLinks = [
    { href: "/collector/dashboard", label: "Dashboard" },
    { href: "/collector/reconciliation", label: "Reconciliation" },
    { href: "/susu/support", label: "Support" },
  ];

  const sheetItems = [
    { href: "/collector/dashboard", label: "Dashboard", icon: LayoutDashboard },
    ...(zeliEnabled ? [{ href: "/zeli", label: "Zeli Assistant", icon: Sparkles }] : []),
    { href: "/collector/reconciliation", label: "My reconciliation", icon: ClipboardCheck },
    { href: "/susu/support", label: "Support", icon: LifeBuoy },
    { href: "/collector/settings", label: "Settings", icon: Settings },
  ].map((item) => ({
    ...item,
    active:
      item.href === "/collector/dashboard"
        ? pathname === item.href
        : pathname === item.href || pathname.startsWith(item.href + "/"),
  }));

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col app-has-bottom-nav">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 py-2.5">
          <AppBrand tenantName={tenantName} markSize={30} href="/collector/dashboard" />
          <nav aria-label="Primary" className="app-top-nav">
            {desktopLinks.map((link) => {
              const active =
                link.href === "/collector/dashboard"
                  ? pathname === link.href
                  : pathname === link.href || pathname.startsWith(link.href + "/");
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className="app-top-nav__link"
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
          <div className="relative">
            <button
              ref={triggerRef}
              type="button"
              onClick={() => setShowMenu((value) => !value)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-control text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              aria-label="Open menu"
              aria-haspopup="menu"
              aria-expanded={showMenu}
              aria-controls="collector-menu"
            >
              <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            {showMenu && (
              <>
                <button
                  type="button"
                  className="fixed inset-0 z-40 cursor-default"
                  aria-label="Close menu"
                  tabIndex={-1}
                  onClick={() => setShowMenu(false)}
                />
                <div
                  id="collector-menu"
                  role="menu"
                  className="absolute right-0 top-full z-50 mt-1 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
                >
                  <Link
                    href="/collector/dashboard"
                    role="menuitem"
                    onClick={() => setShowMenu(false)}
                    className="flex min-h-[2.75rem] items-center gap-3 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    <LayoutDashboard size={15} aria-hidden /> Dashboard
                  </Link>
                  {zeliEnabled && (
                    <Link
                      href="/zeli"
                      role="menuitem"
                      onClick={() => setShowMenu(false)}
                      className="flex min-h-[2.75rem] items-center gap-3 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50"
                    >
                      <Sparkles size={15} aria-hidden /> Zeli Assistant
                    </Link>
                  )}
                  <Link
                    href="/collector/reconciliation"
                    role="menuitem"
                    onClick={() => setShowMenu(false)}
                    className="flex min-h-[2.75rem] items-center gap-3 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    <ClipboardCheck size={15} aria-hidden /> My reconciliation
                  </Link>
                  <Link
                    href="/susu/support"
                    role="menuitem"
                    onClick={() => setShowMenu(false)}
                    className="flex min-h-[2.75rem] items-center gap-3 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    <LifeBuoy size={15} aria-hidden /> Support
                  </Link>
                  <Link
                    href="/collector/settings"
                    role="menuitem"
                    onClick={() => setShowMenu(false)}
                    className="flex min-h-[2.75rem] items-center gap-3 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    <Settings size={15} aria-hidden /> Settings
                  </Link>
                  <hr className="my-1 border-slate-100" />
                  <ConfirmSignOutButton
                    className="flex min-h-[2.75rem] w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-red-600 hover:bg-red-50"
                    icon={null}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </header>
      <WorkspaceSwitcher current="susu" bothModules={bothModules} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-5">
        <div className="mb-4">
          <BackLink
            href="/collector/dashboard"
            hiddenPaths={[
              "/collector/dashboard",
              "/collector/reconciliation",
              "/susu/support",
            ]}
          />
        </div>
        {children}
      </main>
      <footer className="border-t border-slate-200 bg-white">
        <div className="px-4 py-4 text-center">
          <p className="text-xs text-slate-400">
            MaaCash{tenantName ? ` · ${tenantName}` : ""}
          </p>
          <BloomCoreAttribution className="mt-1 text-slate-400" />
        </div>
      </footer>

      <BottomNav
        items={[
          { href: "/collector/dashboard", label: "Home", icon: LayoutDashboard, exact: true },
          { href: "/collector/reconciliation", label: "Reconcile", icon: ClipboardCheck },
          { href: "/susu/support", label: "Support", icon: LifeBuoy },
          {
            kind: "button",
            label: "More",
            icon: MoreHorizontal,
            onClick: () => setSheetOpen(true),
            expanded: sheetOpen,
            controls: "collector-nav-sheet",
          },
        ]}
      />

      <MobileNavSheet
        id="collector-nav-sheet"
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Susu menu"
        items={sheetItems}
        footer={
          <ConfirmSignOutButton
            className="flex min-h-[3rem] w-full items-center gap-3 rounded-control px-1 text-left text-[0.9375rem] font-medium text-red-600 hover:bg-red-50"
            icon={null}
          />
        }
      />
    </div>
  );
}
