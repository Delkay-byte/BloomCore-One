"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Bottom-sheet navigation for phones.
 *
 * Opened from the "More" entry in the mobile bottom bar. It lists every
 * destination for the role so the compact bar never hides a feature. Closes on
 * Escape, on the backdrop and after navigating. Focus moves to the close
 * button when opened, and the page behind does not scroll.
 */

export interface SheetNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  active?: boolean;
}

export default function MobileNavSheet({
  id,
  open,
  onClose,
  title,
  items,
  footer,
}: {
  id?: string;
  open: boolean;
  onClose: () => void;
  title: string;
  items: SheetNavItem[];
  footer?: React.ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !sheetRef.current) return;
      const focusable = Array.from(
        sheetRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!sheetRef.current.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] md:hidden">
      <button
        type="button"
        className="absolute inset-0 cursor-default bg-slate-950/50"
        aria-label="Close navigation"
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        ref={sheetRef}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto overscroll-contain rounded-t-2xl bg-white px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <p className="text-base font-semibold text-slate-900">{title}</p>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100"
            aria-label="Close menu"
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        <nav aria-label={`${title} navigation`}>
          <ul className="divide-y divide-slate-100">
            {items.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onClose}
                  aria-current={item.active ? "page" : undefined}
                  className={`flex min-h-[3rem] items-center gap-3 px-1 text-[0.9375rem] font-medium ${
                    item.active ? "text-brand-700" : "text-slate-700 hover:text-brand-700"
                  }`}
                >
                  <item.icon
                    size={18}
                    aria-hidden
                    className={item.active ? "text-gold-600" : "text-brand-500"}
                  />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {footer && <div className="mt-3 border-t border-slate-100 pt-3">{footer}</div>}
      </div>
    </div>
  );
}
