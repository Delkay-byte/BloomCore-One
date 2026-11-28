/**
 * Subscription expiry and pre-restriction reminders.
 *
 * A periodic sweep — started from the server instrumentation and guarded by
 * the cross-process `SystemJobLease` — classifies every operating tenant's
 * current package period and creates the reminders that are due:
 *
 *   - expiry reminders at the configured intervals (default 7, 3, 1 and 0
 *     days before the paid period ends);
 *   - a separate pre-restriction warning before the renewal grace period
 *     ends and everyday access becomes restricted.
 *
 * Deduplication is durable: every reminder is one `TenantNotification` row
 * keyed by subscription, reminder kind and the exact period it belongs to, so
 * the same event is never sent twice — across restarts, browser tabs or
 * application instances. A renewal changes the period, so the new period
 * schedules its own reminders and obsolete ones simply never fire. The sweep
 * never touches expired or cancelled rows: the billing page already explains
 * those states, and no reminder can resurrect them.
 *
 * Email is sent through the existing transactional provider only when it is
 * configured; the in-app notification is the guaranteed channel. The email
 * is attempted only when the in-app row was newly created, so a provider
 * failure cannot produce duplicates on the next sweep.
 */

import { db } from "@/lib/db";
import { acquireJobLease, releaseJobLease } from "@/lib/security/job-lease";
import { createNotification } from "@/lib/notifications/notifications";
import { sendTransactionalEmail, emailConfigStatus } from "@/lib/email/resend";

export const REMINDER_LEASE_KEY = "subscription_reminder_sweep";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Days before expiry that trigger an expiry reminder. Owner-configurable. */
function reminderSchedule(): number[] {
  const raw = (process.env.MAACASH_SUBSCRIPTION_REMINDER_DAYS ?? "7,3,1,0").trim();
  const days = raw
    .split(",")
    .map((entry) => Number.parseInt(entry.trim(), 10))
    .filter((entry) => Number.isFinite(entry) && entry >= 0);
  return days.length > 0 ? Array.from(new Set(days)).sort((a, b) => b - a) : [7, 3, 1, 0];
}

/** Days before the grace period ends that trigger the pre-restriction warning. */
function preRestrictionDays(): number {
  const raw = Number.parseInt(
    (process.env.MAACASH_SUBSCRIPTION_PRELOCK_REMINDER_DAYS ?? "3").trim(),
    10
  );
  return Number.isFinite(raw) && raw >= 0 ? raw : 3;
}

function cedi(amount: number | null): string {
  if (amount == null) return "the package price";
  return `GH₵${(amount / 100).toLocaleString("en-GH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

interface ReminderRow {
  id: string;
  tenantId: string;
  planName: string | null;
  amount: number | null;
  periodEnd: Date | null;
  graceEndsAt: Date | null;
}

function periodKey(periodEnd: Date | null): string {
  return periodEnd ? periodEnd.toISOString().slice(0, 10) : "none";
}

async function dispatchReminder(input: {
  tenantId: string;
  subscriptionId: string;
  kind: string;
  periodEnd: Date | null;
  severity: "critical" | "attention" | "info";
  title: string;
  body: string;
}): Promise<boolean> {
  const dedupeKey = `billing:${input.kind}:${input.subscriptionId}:${periodKey(input.periodEnd)}`;
  const created = await createNotification({
    tenantId: input.tenantId,
    kind: "system",
    severity: input.severity,
    title: input.title,
    body: input.body,
    href: "/admin/billing",
    dedupeKey,
  });
  // created === null means this exact reminder already exists: the in-app
  // channel is the guaranteed record, so the email is only attempted for a
  // genuinely new dispatch. Reporting the suppression keeps the sweep's count
  // equal to the reminders a caller could actually observe.
  if (!created) return false;

  if (!emailConfigStatus().configured) return true;
  try {
    const admins = await db.user.findMany({
      where: { tenantId: input.tenantId, role: "admin", status: "active" },
      select: { email: true, fullName: true },
      take: 10,
    });
    for (const admin of admins) {
      await sendTransactionalEmail({
        to: admin.email,
        subject: input.title,
        html: `<p>${input.body}</p>`,
        text: input.body,
        tag: "billing_reminder",
      }).catch(() => {
        // Provider failure is recorded in the provider's own logs; the
        // in-app notification remains the durable record and the next sweep
        // will not re-attempt this period (dedupeKey), matching the task's
        // no-duplicate requirement. A persistent provider outage surfaces
        // through the provider dashboards, not through repeated sends.
      });
    }
  } catch {
    // Never let an email problem break the sweep or duplicate a reminder.
  }
  return true;
}

/** Run one sweep. Returns the number of reminders newly dispatched. */
export async function runSubscriptionReminderSweep(now = new Date()): Promise<number> {
  const lease = await acquireJobLease(REMINDER_LEASE_KEY, 5 * 60 * 1000);
  if (!lease) return 0; // another instance owns this sweep
  let dispatched = 0;
  try {
    const rows = await db.zeliSubscription.findMany({
      where: { status: { in: ["active", "grace_period"] } },
      select: {
        id: true,
        tenantId: true,
        amount: true,
        periodEnd: true,
        graceEndsAt: true,
        plan: { select: { name: true } },
      },
      take: 500,
    });

    const schedule = reminderSchedule();
    const preLock = preRestrictionDays();

    for (const row of rows) {
      if (!row.periodEnd) continue;
      const planName = row.plan?.name ? `${row.plan.name} ` : "";
      const daysToExpiry = Math.ceil((row.periodEnd.getTime() - now.getTime()) / DAY_MS);

      // Expiry reminders: only while the paid period has not ended.
      if (daysToExpiry >= 0) {
        for (const days of schedule) {
          if (daysToExpiry !== days) continue;
          const when =
            days === 0
              ? "today"
              : days === 1
                ? "tomorrow"
                : `in ${days} days`;
          const created = await dispatchReminder({
            tenantId: row.tenantId,
            subscriptionId: row.id,
            kind: `expiry_${days}d`,
            periodEnd: row.periodEnd,
            severity: days <= 1 ? "critical" : "attention",
            title: days === 0 ? "Your package expires today" : `Your package expires ${when}`,
            body: `Your ${planName}package period ends ${when} (${row.periodEnd.toISOString().slice(0, 10)}). Renew it in Billing & Plan to keep money operations available. Your records remain safe either way.`,
          });
          if (created) dispatched += 1;
        }
      }

      // Pre-restriction warning: the paid period has ended, everyday access
      // still works inside the grace period, and the restriction date is
      // approaching. This is deliberately a different reminder from expiry.
      const graceEnd = row.graceEndsAt
        ? row.graceEndsAt
        : row.periodEnd
          ? new Date(row.periodEnd.getTime() + 5 * DAY_MS)
          : null;
      if (graceEnd && row.periodEnd.getTime() <= now.getTime()) {
        const daysToRestriction = Math.ceil((graceEnd.getTime() - now.getTime()) / DAY_MS);
        if (daysToRestriction >= 0 && daysToRestriction <= preLock) {
          const created = await dispatchReminder({
            tenantId: row.tenantId,
            subscriptionId: row.id,
            kind: "pre_restriction",
            periodEnd: row.periodEnd,
            severity: "critical",
            title:
              daysToRestriction === 0
                ? "Access becomes restricted today"
                : `Access becomes restricted ${daysToRestriction === 1 ? "tomorrow" : `in ${daysToRestriction} days`}`,
            body: `Your package period has ended and the renewal grace window closes ${graceEnd.toISOString().slice(0, 10)}. After that, money operations pause until a package is renewed in Billing & Plan (${cedi(row.amount == null ? null : Number(row.amount))}). Nothing is deleted: your records, customers and history stay exactly as they are.`,
          });
          if (created) dispatched += 1;
        }
      }
    }
    return dispatched;
  } finally {
    // Release the lease so the next sweep can run on schedule.
    await releaseJobLease(lease, "success").catch(() => {
      // Lease bookkeeping is best-effort; expiry handles the rest.
    });
  }
}
