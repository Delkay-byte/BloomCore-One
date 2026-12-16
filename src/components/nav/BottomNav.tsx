"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";

/**
 * Shared mobile bottom navigation.
 *
 * Phones are the primary device for almost every MaaCash user, so the main
 * destinations for the signed-in role live in a fixed, thumb-reachable bar at
 * the bottom of the screen. The bar is hidden from `md` upward, where each
 * shell exposes its own desktop navigation (sidebar or top bar).
 *
 * Every destination is a real link with `aria-current="page"` when active and
 * a minimum 56px touch target. A `button` entry opens the role's full
 * navigation sheet ("More"), so no destination is ever removed on mobile.
 */

export interface BottomNavLink {
  kind?: "link";
  href: string;
  label: string;
  icon: LucideIcon;
  /** Extra path prefixes that also mark this destination active. */
  match?: string[];
  /** Only highlight on an exact path match (used for dashboards). */
  exact?: boolean;
}

export interface BottomNavButton {
  kind: "button";
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  expanded?: boolean;
  controls?: string;
}

export type BottomNavEntry = BottomNavLink | BottomNavButton;

function linkIsActive(pathname: string, entry: BottomNavLink) {
  if (entry.exact) return pathname === entry.href;
  const prefixes = [entry.href, ...(entry.match ?? [])];
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix + "/")
  );
}

export default function BottomNav({
  items,
  label = "Primary navigation",
}: {
  items: BottomNavEntry[];
  label?: string;
}) {
  const pathname = usePathname();

  return (
    <nav aria-label={label} className="app-bottom-nav">
      <div className="app-bottom-nav__inner">
        {items.map((entry) => {
          if (entry.kind === "button") {
            return (
              <button
                key={entry.label}
                type="button"
                onClick={entry.onClick}
                className="app-bottom-nav__item"
                aria-expanded={entry.expanded}
                aria-controls={entry.controls}
              >
                <entry.icon size={21} aria-hidden />
                <span>{entry.label}</span>
              </button>
            );
          }

          const active = linkIsActive(pathname, entry);
          return (
            <Link
              key={entry.href}
              href={entry.href}
              aria-current={active ? "page" : undefined}
              className="app-bottom-nav__item"
            >
              <entry.icon size={21} aria-hidden />
              <span>{entry.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
