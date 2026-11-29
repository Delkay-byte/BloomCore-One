import type { Metadata } from "next";
import PlatformResetPasswordForm from "./PlatformResetPasswordForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Reset platform password",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default async function PlatformResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  return <PlatformResetPasswordForm token={token} />;
}
