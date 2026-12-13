import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";
import EnvironmentBadge from "@/components/EnvironmentBadge";
import { getEnvironmentLabel } from "@/lib/environment-label";
import LegacyHostNotice from "@/components/LegacyHostNotice";
import TabSessionProvider from "@/components/TabSessionProvider";
import OfflineBootstrap from "@/components/OfflineBootstrap";
import OfflineSessionGuard from "@/components/OfflineSessionGuard";
import ToastProvider from "@/components/ui/Toast";
import {
  PRODUCT_DESCRIPTOR,
  PRODUCT_NAME,
  PRODUCT_POSITIONING,
  PRODUCT_TAGLINE,
  SITE_URL,
  absoluteUrl,
  shouldShowLegacyHostNotice,
} from "@/lib/site";
import { rootRobotsMetadata } from "@/lib/metadata";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${PRODUCT_NAME} — ${PRODUCT_DESCRIPTOR}`,
    template: `%s · ${PRODUCT_NAME}`,
  },
  description: PRODUCT_POSITIONING,
  applicationName: PRODUCT_NAME,
  manifest: "/manifest.json",
  // Staging is a private acceptance environment: never index it or ask search
  // engines to follow its links. Production metadata is unchanged.
  ...(rootRobotsMetadata() ? { robots: rootRobotsMetadata() } : {}),
  openGraph: {
    type: "website",
    siteName: PRODUCT_NAME,
    title: `${PRODUCT_NAME} — ${PRODUCT_DESCRIPTOR}`,
    description: PRODUCT_POSITIONING,
    images: [
      {
        url: absoluteUrl("/branding/maacash-og.png"),
        width: 1200,
        height: 630,
        alt: `${PRODUCT_NAME} — ${PRODUCT_TAGLINE}`,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${PRODUCT_NAME} — ${PRODUCT_DESCRIPTOR}`,
    description: PRODUCT_POSITIONING,
    images: [absoluteUrl("/branding/maacash-og.png")],
  },
  icons: {
    icon: [
      { url: "/branding/maacash-icon.svg", type: "image/svg+xml" },
      { url: "/branding/maacash-icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: PRODUCT_NAME,
  },
};

// maximumScale removed: users must be able to pinch-zoom (WCAG 1.4.4).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0e4d34",
};

// Nonce-based CSP requires every HTML page to be rendered per request so
// Next.js can attach the request nonce to its script tags.
export const dynamic = "force-dynamic";

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("host") ?? requestHeaders.get("x-forwarded-host");
  const showLegacyNotice = shouldShowLegacyHostNotice(host);
  // Resolved on the server only: the browser bundle has no APP_ENV or
  // DATABASE_URL, so the client must not compute this itself.
  const environmentLabel = getEnvironmentLabel();

  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>
        {showLegacyNotice ? <LegacyHostNotice /> : null}
        <ToastProvider>
          <TabSessionProvider />
          <OfflineBootstrap />
          <OfflineSessionGuard />
          <EnvironmentBadge label={environmentLabel} />
          {children}
        </ToastProvider>
      </body>
    </html>
  );
}
