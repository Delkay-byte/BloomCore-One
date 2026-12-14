/**
 * Durable trial reminders.
 *
 * The scheduler runs on the server, not in a browser. Each reminder is a row
 * keyed by (trial, event, recipient, channel), so a restart, a delayed job or
 * two application instances cannot deliver it twice. Email failures stay in the
 * table and retry with backoff; a converted or cancelled trial suppresses every
 * future message.
 *
 * Displayed business dates use Africa/Accra. Storage is UTC.
 */

import { db } from "@/lib/db";
import { acquireJobLease, releaseJobLease } from "@/lib/security/job-lease";
import { createNotification } from "@/lib/notifications/notifications";
import { appBaseUrl, emailConfigStatus, sendTransactionalEmail } from "@/lib/email/resend";
import { formatTrialDateTime, TRIAL_BILLING_HREF } from "@/lib/billing/workspace-trial";
import { resolveUserBranchScope } from "@/lib/branch";

export const TRIAL_REMINDER_LEASE_KEY = "workspace_trial_reminder_sweep";
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_EMAIL_ATTEMPTS = 8;
const BACKOFF_MINUTES = [1, 5, 15, 60, 180, 360, 720];

export type TrialReminderEvent = "trial_3d" | "trial_1d" | "trial_expiry";

interface DueEvent {
  event: TrialReminderEvent;
  offsetMs: number;
}

const EVENTS: DueEvent[] = [
  { event: "trial_3d", offsetMs: 3 * DAY_MS },
  { event: "trial_1d", offsetMs: 1 * DAY_MS },
  { event: "trial_expiry", offsetMs: 0 },
];

/** The most relevant due event at this instant, or null. */
export function dueTrialEvent(expiresAt: Date, now: Date): TrialReminderEvent | null {
  const remaining = expiresAt.getTime() - now.getTime();
  if (remaining <= 0) return "trial_expiry";
  if (remaining <= 1 * DAY_MS) return "trial_1d";
  if (remaining <= 3 * DAY_MS) return "trial_3d";
  return null;
}

function eventOffset(event: TrialReminderEvent): number {
  return EVENTS.find((candidate) => candidate.event === event)!.offsetMs;
}

function reminderCopy(input: {
  event: TrialReminderEvent;
  businessName: string;
  planName: string;
  expiresAt: Date;
}) {
  const when = formatTrialDateTime(input.expiresAt);
  if (input.event === "trial_expiry") {
    return {
      title: "Your MaaCash free trial has ended",
      subject: "Your MaaCash free trial has ended",
      body:
        `The free trial for ${input.businessName} ended on ${when}. ` +
        "Your records remain available, and you can still view history and reports. " +
        "New money operations need an active package. Choose one from Billing & Plan.",
      severity: "critical" as const,
    };
  }
  const days = input.event === "trial_1d" ? 1 : 3;
  return {
    title: `Your MaaCash free trial ends in ${days} day${days === 1 ? "" : "s"}`,
    subject: `Your MaaCash free trial ends in ${days} day${days === 1 ? "" : "s"}`,
    body:
      `The ${input.planName} trial for ${input.businessName} ends on ${when}. ` +
      `You have ${days} day${days === 1 ? "" : "s"} left to choose a package and keep using your business operations. ` +
      "Your records remain available after the trial, but operational features need an active package. " +
      "Choose a package from Billing & Plan.",
    severity: days === 1 ? ("critical" as const) : ("attention" as const),
  };
}

/** Active administrators who may manage billing for this tenant. */
async function billingRecipients(tenantId: string): Promise<Array<{ id: string; email: string }>> {
  const tenant = await db.businessTenant.findUnique({
    where: { id: tenantId },
    select: { primaryAdminUserId: true },
  });
  if (!tenant) return [];
  const admins = await db.user.findMany({
    where: {
      tenantId,
      role: "admin",
      status: "active",
      emailVerified: true,
      OR: [{ locationId: null }, ...(tenant.primaryAdminUserId ? [{ id: tenant.primaryAdminUserId }] : [])],
    },
    select: { id: true, email: true },
    take: 20,
  });
  return admins;
}

async function enqueueReminder(input: {
  trialId: string;
  event: TrialReminderEvent;
  tenantId: string;
  expiresAt: Date;
  now: Date;
}): Promise<number> {
  const recipients = await billingRecipients(input.tenantId);
  const scheduledFor = new Date(input.expiresAt.getTime() - eventOffset(input.event));
  const identities = [
    { recipientKey: "tenant", channel: "in_app" },
    ...recipients.map((recipient) => ({ recipientKey: recipient.id, channel: "email" })),
  ];
  let created = 0;
  for (const identity of identities) {
    try {
      await db.workspaceTrialReminder.create({
        data: {
          trialId: input.trialId,
          event: input.event,
          recipientKey: identity.recipientKey,
          channel: identity.channel,
          status: "pending",
          scheduledFor,
          nextAttemptAt: input.now,
        },
      });
      created += 1;
    } catch (error) {
      if ((error as { code?: string })?.code !== "P2002") throw error;
    }
  }
  return created;
}

async function retryAt(attempts: number, now: Date): Promise<Date> {
  const minutes = BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length - 1)];
  return new Date(now.getTime() + minutes * 60 * 1000);
}

export interface TrialReminderResult {
  expired: number;
  remindersQueued: number;
  inAppSent: number;
  emailSent: number;
  emailFailed: number;
  suppressed: number;
}

/** One reminder sweep. Safe to run concurrently; the lease and unique keys win. */
export async function runWorkspaceTrialReminderSweep(now: Date = new Date()): Promise<TrialReminderResult> {
  const result: TrialReminderResult = {
    expired: 0, remindersQueued: 0, inAppSent: 0, emailSent: 0, emailFailed: 0, suppressed: 0,
  };
  const lease = await acquireJobLease(TRIAL_REMINDER_LEASE_KEY, 5 * 60 * 1000);
  if (!lease) return result;

  try {
    // A converted or cancelled trial can never remind again.
    const suppressed = await db.workspaceTrialReminder.updateMany({
      where: {
        status: { in: ["pending", "failed"] },
        trial: { status: { in: ["converted", "cancelled"] } },
      },
      data: { status: "suppressed", lastError: "Trial is no longer active." },
    });
    result.suppressed += suppressed.count;

    // Queue the most relevant event for every active trial, and the expiry
    // event for a trial that has just ended.
    const trials = await db.workspaceTrial.findMany({
      where: { status: "active", startedAt: { not: null }, expiresAt: { not: null } },
      select: { id: true, tenantId: true, expiresAt: true },
      take: 500,
    });
    for (const trial of trials) {
      const event = dueTrialEvent(trial.expiresAt!, now);
      if (!event) continue;
      result.remindersQueued += await enqueueReminder({
        trialId: trial.id,
        event,
        tenantId: trial.tenantId,
        expiresAt: trial.expiresAt!,
        now,
      });
      if (event === "trial_expiry") {
        const { expireWorkspaceTrial } = await import("@/lib/billing/workspace-trial");
        if (await expireWorkspaceTrial(trial.id, now)) result.expired += 1;
      }
    }

    // Deliver due rows, including retries left by an earlier sweep or restart.
    const due = await db.workspaceTrialReminder.findMany({
      where: {
        status: { in: ["pending", "failed"] },
        attempts: { lt: MAX_EMAIL_ATTEMPTS },
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        trial: { status: { in: ["active", "expired"] } },
      },
      orderBy: { createdAt: "asc" },
      take: 200,
      select: {
        id: true, trialId: true, event: true, recipientKey: true, channel: true, attempts: true,
        trial: {
          select: {
            tenantId: true, expiresAt: true,
            tenant: { select: { name: true } },
            plan: { select: { name: true } },
          },
        },
      },
    });

    for (const row of due) {
      if (!row.trial.expiresAt) continue;
      const copy = reminderCopy({
        event: row.event as TrialReminderEvent,
        businessName: row.trial.tenant.name,
        planName: row.trial.plan.name,
        expiresAt: row.trial.expiresAt,
      });
      try {
        if (row.channel === "in_app") {
          await createNotification({
            tenantId: row.trial.tenantId,
            audience: "tenant",
            kind: "system",
            severity: copy.severity,
            title: copy.title,
            body: copy.body,
            href: TRIAL_BILLING_HREF,
            dedupeKey: `workspace-trial:${row.trialId}:${row.event}`,
          });
          await db.workspaceTrialReminder.update({
            where: { id: row.id },
            data: { status: "sent", sentAt: now, lastError: null },
          });
          result.inAppSent += 1;
          continue;
        }

        const user = await db.user.findUnique({
          where: { id: row.recipientKey },
          select: { email: true, status: true, emailVerified: true },
        });
        if (!user || user.status !== "active" || !user.emailVerified) {
          await db.workspaceTrialReminder.update({
            where: { id: row.id },
            data: { status: "suppressed", lastError: "Recipient is no longer eligible." },
          });
          result.suppressed += 1;
          continue;
        }
        if (!emailConfigStatus().configured) {
          await db.workspaceTrialReminder.update({
            where: { id: row.id },
            data: {
              status: "failed",
              attempts: { increment: 1 },
              lastError: "Transactional email is not configured.",
              nextAttemptAt: await retryAt(row.attempts + 1, now),
            },
          });
          result.emailFailed += 1;
          continue;
        }

        const link = `${appBaseUrl()}${TRIAL_BILLING_HREF}`;
        const delivery = await sendTransactionalEmail({
          to: user.email,
          subject: copy.subject,
          text: `${copy.body}\n\nOpen Billing & Plan: ${link}`,
          html: `<p>${escapeHtml(copy.body)}</p><p><a href="${link}">Open Billing &amp; Plan</a></p>`,
          tag: "workspace_trial",
          idempotencyKey: `workspace-trial-reminder:${row.id}`,
        });
        if (delivery.ok) {
          await db.workspaceTrialReminder.update({
            where: { id: row.id },
            data: {
              status: "sent",
              sentAt: now,
              lastError: null,
              providerMessageId: delivery.providerMessageId ?? null,
            },
          });
          result.emailSent += 1;
        } else {
          await db.workspaceTrialReminder.update({
            where: { id: row.id },
            data: {
              status: "failed",
              attempts: { increment: 1 },
              lastError: delivery.status
                ? `Provider rejected the email (status ${delivery.status}).`
                : "Email delivery failed.",
              nextAttemptAt: await retryAt(row.attempts + 1, now),
            },
          });
          result.emailFailed += 1;
        }
      } catch (error) {
        await db.workspaceTrialReminder.update({
          where: { id: row.id },
          data: {
            status: "failed",
            attempts: { increment: 1 },
            lastError: error instanceof Error ? error.name : "Unknown delivery error",
            nextAttemptAt: await retryAt(row.attempts + 1, now),
          },
        });
        result.emailFailed += 1;
      }
    }

    return result;
  } finally {
    await releaseJobLease(lease, "success").catch(() => undefined);
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
