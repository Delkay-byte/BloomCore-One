"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useEffect } from "react";

const ROUTE_STACK_KEY = "maacash:route-stack";

function readStack(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(ROUTE_STACK_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function writeStack(stack: string[]) {
  try {
    window.sessionStorage.setItem(ROUTE_STACK_KEY, JSON.stringify(stack.slice(-24)));
  } catch {
    // Private browsing or a full storage quota must never break navigation.
  }
}

/**
 * Shared Back control for authenticated MaaCash pages.
 *
 * Visible label and arrow, 52px touch target, safe role-specific fallback when
 * the page was opened directly or the previous entry was outside the app.
 * In-app history is tracked per browser tab in sessionStorage so Back never
 * leaves the application or lands in an unauthorised role's route.
 */
export default function BackLink({
  href,
  label = "Back",
  onBack,
  hiddenPaths = [],
  className = "",
}: {
  href: string;
  label?: string;
  onBack?: () => void;
  hiddenPaths?: string[];
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const stack = readStack();
    if (stack[stack.length - 1] !== pathname) writeStack([...stack, pathname]);
    const onPopState = () => {
      const current = readStack();
      if (current.length > 1) current.pop();
      writeStack(current.length ? current : [pathname]);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [pathname]);

  if (
    hiddenPaths.some(
      (path) => pathname === path || (path !== "/" && pathname.startsWith(path + "/"))
    )
  ) {
    return null;
  }

  return (
    <Link
      href={href}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
          return;
        }
        if (onBack) {
          event.preventDefault();
          onBack();
          return;
        }
        const stack = readStack();
        if (stack.length >= 2 && stack[stack.length - 2] !== pathname) {
          event.preventDefault();
          router.back();
        }
      }}
      className={`inline-flex min-h-[52px] min-w-[52px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 shadow-sm hover:border-brand-400 hover:bg-brand-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${className}`}
    >
      <ArrowLeft size={18} aria-hidden />
      <span>{label}</span>
    </Link>
  );
}
