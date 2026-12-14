"use client";

import { usePathname } from "next/navigation";
import { isPublicMarketingRoute } from "@/lib/public-routes";

/**
 * Internal deployment marker.
 *
 * The label is resolved on the server by `getEnvironmentLabel()` and passed in,
 * so the server render and the hydration render are identical. Reading the
 * environment here instead made the server draw the badge and the browser draw
 * nothing, which is a structural hydration mismatch.
 */
export default function EnvironmentBadge({ label }: { label: string | null }) {
  const pathname = usePathname();
  if (!label) return null;

  // The badge is an internal deployment marker. It never appears on the
  // public marketing site, where a visitor has no business seeing it.
  if (isPublicMarketingRoute(pathname)) return null;

  const colors: Record<string, string> = {
    DEVELOPMENT: "bg-yellow-100 text-yellow-800 border-yellow-300",
    STAGING: "bg-blue-100 text-blue-800 border-blue-300",
    PILOT: "bg-orange-100 text-orange-800 border-orange-300",
    TEST: "bg-gray-100 text-gray-600 border-gray-300",
  };

  return (
    <div
      className={`fixed bottom-3 right-3 z-[9999] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider border rounded ${colors[label] || colors.DEVELOPMENT}`}
      aria-label={`Environment: ${label}`}
    >
      {label}
    </div>
  );
}
