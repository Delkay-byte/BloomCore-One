import Link from "next/link";
import { db } from "@/lib/db";
import { requireTenantCustomer } from "@/lib/tenant";
import { CUSTOMER_PRIVACY_NOTICE } from "@/lib/legal/customer-privacy-notice";
import CustomerPrivacyAcceptance from "@/components/CustomerPrivacyAcceptance";

export const dynamic = "force-dynamic";

/** Customer-accessible copy of the published privacy notice and its receipt. */
export default async function CustomerPrivacyNoticePage() {
  const ctx = await requireTenantCustomer();
  const acceptance = await db.customerPrivacyNoticeAcceptance.findUnique({
    where: {
      customerId_noticeVersion: {
        customerId: ctx.userId,
        noticeVersion: CUSTOMER_PRIVACY_NOTICE.version,
      },
    },
    select: { acceptedAt: true, customerId: true, tenantId: true },
  });
  const current =
    acceptance?.customerId === ctx.userId && acceptance.tenantId === ctx.tenantId
      ? acceptance
      : null;

  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
      <h1 className="text-base font-bold text-slate-900">{CUSTOMER_PRIVACY_NOTICE.title}</h1>
      <p className="mt-1 text-xs text-slate-600">
        Version {CUSTOMER_PRIVACY_NOTICE.version} · SHA-256 {CUSTOMER_PRIVACY_NOTICE.sha256}
      </p>
      <p className="mt-3 text-sm text-slate-600">{CUSTOMER_PRIVACY_NOTICE.statement}</p>
      <Link
        className="btn btn-secondary btn-sm mt-4"
        href={CUSTOMER_PRIVACY_NOTICE.path}
        target="_blank"
        rel="noreferrer"
      >
        Read the published privacy notice
      </Link>
      <p className="mt-3 text-xs text-slate-600">
        {current
          ? `Receipt confirmed ${current.acceptedAt.toLocaleString()}.`
          : "Receipt has not yet been confirmed. Read the notice, then confirm below."}
      </p>
      <CustomerPrivacyAcceptance
        version={CUSTOMER_PRIVACY_NOTICE.version}
        accepted={Boolean(current)}
      />
      <Link className="btn btn-secondary btn-sm mt-4" href="/customer/dashboard">
        Return to dashboard
      </Link>
    </section>
  );
}
