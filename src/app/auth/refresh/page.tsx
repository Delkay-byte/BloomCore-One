import type { Metadata } from "next";
import { safeRefreshTarget } from "@/lib/security/subscription-assertion";
import RefreshBridge from "./RefreshBridge";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Refreshing your session",
  robots: { index: false, follow: false },
};

/**
 * Transparent assertion-refresh bridge.
 *
 * The middleware sends a navigation here when the tab still holds a routing
 * assertion minted under an older policy (or with no server-resolved
 * subscription state). This page carries no business data. Its client half
 * asks the tab service worker to re-mint the assertion with the tab proof,
 * then returns the browser to the page it originally requested. A failed
 * refresh shows recovery links instead of looping.
 */
export default async function AuthRefreshPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; again?: string }>;
}) {
  const params = await searchParams;
  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="card w-full max-w-md text-center">
        <h1 className="text-lg font-semibold text-slate-900">
          Refreshing your session
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Confirming your account access. This takes a moment and you will not
          need to sign in again.
        </p>
        <RefreshBridge
          next={safeRefreshTarget(params.next)}
          again={params.again === "1"}
        />
      </div>
    </main>
  );
}
