import type { Metadata } from "next";
import PlatformForgotPasswordForm from "./PlatformForgotPasswordForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Platform password recovery",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

/**
 * Public platform recovery request. Deliberately outside the `(console)` group
 * so no platform session, sidebar or tenant guard is involved.
 */
export default function PlatformForgotPasswordPage() {
  return <PlatformForgotPasswordForm />;
}
