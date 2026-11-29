"use server";

import { headers } from "next/headers";
import { db } from "@/lib/db";
import { revokeAllUserSessions } from "@/lib/auth";
import { hashPlatformPassword, validatePasswordPolicy } from "@/lib/platform-auth";
import { createPlatformAuditLog, PLATFORM_AUDIT_ACTIONS } from "@/lib/platform-audit";
import { sendTransactionalEmail } from "@/lib/email/resend";
import {
  platformPasswordChangedEmail,
  platformPasswordResetEmail,
} from "@/lib/email/templates";
import { getClientIp } from "@/lib/security/client-ip";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { RATE_LIMITS } from "@/lib/security/config";
import { humanizeSeconds } from "@/lib/security/auth-guard";
import { recordSecurityEvent } from "@/lib/security/events";
import { verifyTurnstile } from "@/lib/security/turnstile";
import { TURNSTILE_ACTIONS } from "@/lib/security/turnstile-actions";
import {
  PLATFORM_RECOVERY_INVALID_LINK_MESSAGE,
  PLATFORM_RECOVERY_TOKEN_TTL_MS,
  ensureMinimumResponseTime,
  generatePlatformRecoveryToken,
  hashPlatformRecoveryToken,
  isMissingRecoveryTable,
  normalizeRecoveryEmail,
} from "@/lib/security/platform-recovery";

/**
 * Public Platform Super Admin password recovery.
 *
 * This is the only unauthenticated path that can change a platform password,
 * and it never bypasses MFA: it replaces the password factor only. The account
 * keeps its MFA secret, recovery codes, enrollment state and policy, and the
 * next sign-in still follows the existing MFA challenge. No session is created
 * here.
 */

export interface PlatformRecoveryActionResult {
  success: boolean;
  error?: string;
}

async function currentIp(): Promise<string | null> {
  try {
    return getClientIp(await headers()).ip;
  } catch {
    return null;
  }
}

function throttled(retryAfterSeconds: number): PlatformRecoveryActionResult {
  return {
    success: false,
    error: `Too many recovery requests. Please try again in ${humanizeSeconds(retryAfterSeconds)}.`,
  };
}

/**
 * Request a recovery email.
 *
 * Every syntactically valid address receives the same body. Unknown, inactive
 * and ineligible accounts do the same work (rate limiting, lookup, token
 * generation, response padding) but send nothing.
 */
export async function requestPlatformPasswordRecovery(
  email: string,
  turnstileToken?: string | null
): Promise<PlatformRecoveryActionResult> {
  const startedAt = Date.now();
  const normalizedEmail = normalizeRecoveryEmail(typeof email === "string" ? email : "");

  if (!normalizedEmail || normalizedEmail.length > 320 || !normalizedEmail.includes("@")) {
    await ensureMinimumResponseTime(startedAt);
    return { success: true };
  }

  const ip = await currentIp();

  if (ip) {
    const ipLimit = await consumeRateLimit(
      "platform_recovery:ip",
      ip,
      RATE_LIMITS.platformRecoveryIp
    );
    if (!ipLimit.allowed) return throttled(ipLimit.retryAfterSeconds);
  }


  const turnstile = await verifyTurnstile({
    token: turnstileToken,
    action: TURNSTILE_ACTIONS.platformPasswordReset,
    ip,
  });
  if (!turnstile.ok) {
    recordSecurityEvent({
      event: "platform.password_recovery_turnstile_failed",
      outcome: "blocked",
      route: "/platform/forgot-password",
      ip,
      reason: turnstile.reason,
      detail: turnstile.errorCodes?.join(","),
    });
    return {
      success: false,
      error:
        "Security verification failed. Please complete the challenge again and retry.",
    };
  }

  // Counted only after the challenge passes, so an attacker cannot exhaust a
  // victim's identifier budget without solving Turnstile. The counter still
  // increments for existing and non-existing addresses identically, so it can
  // never reveal whether the address exists.
  const identifierLimit = await consumeRateLimit(
    "platform_recovery:identifier",
    normalizedEmail,
    RATE_LIMITS.platformRecoveryIdentifier
  );
  if (!identifierLimit.allowed) return throttled(identifierLimit.retryAfterSeconds);

  const admin = await db.platformSuperAdmin.findUnique({
    where: { email: normalizedEmail },
    select: { id: true, email: true, fullName: true, status: true },
  });

  // Only an active platform administrator is eligible. Inactive and unknown
  // accounts follow the same branch: no token, no email, same response.
  if (!admin || admin.status !== "active") {
    recordSecurityEvent({
      event: "platform.password_recovery_requested",
      outcome: "blocked",
      route: "/platform/forgot-password",
      ip,
      reason: admin ? "inactive" : "no_match",
    });
    await ensureMinimumResponseTime(startedAt);
    return { success: true };
  }

  const rawToken = generatePlatformRecoveryToken();
  const tokenHash = hashPlatformRecoveryToken(rawToken);
  const expiresAt = new Date(Date.now() + PLATFORM_RECOVERY_TOKEN_TTL_MS);

  try {
    await db.$transaction(async (tx) => {
      // Reissuing invalidates every earlier outstanding link for this account.
      await tx.platformPasswordResetToken.deleteMany({
        where: { platformAdminId: admin.id },
      });
      await tx.platformPasswordResetToken.create({
        data: { platformAdminId: admin.id, tokenHash, expiresAt },
      });
    });
  } catch (error) {
    if (!isMissingRecoveryTable(error)) throw error;
    // The additive migration has not been applied on this deployment. Never
    // leak infrastructure state to the caller and never claim an email was sent.
    console.error("[PLATFORM] Recovery token store is unavailable (migration missing).");
    recordSecurityEvent({
      event: "platform.password_recovery_unavailable",
      outcome: "error",
      route: "/platform/forgot-password",
      ip,
      reason: "schema",
    });
    await ensureMinimumResponseTime(startedAt);
    return { success: true };
  }

  const template = platformPasswordResetEmail({
    fullName: admin.fullName,
    token: rawToken,
    expiresInMinutes: Math.round(PLATFORM_RECOVERY_TOKEN_TTL_MS / 60000),
  });
  const delivery = await sendTransactionalEmail({
    to: admin.email,
    ...template,
    tag: "platform_password_recovery",
  });

  if (!delivery.ok) {
    // A token the administrator cannot receive must not stay usable, and a
    // failed send must not start a silent dead end.
    await db.platformPasswordResetToken
      .deleteMany({ where: { tokenHash } })
      .catch(() => undefined);
    recordSecurityEvent({
      event: "platform.password_recovery_delivery_failed",
      outcome: "error",
      route: "/platform/forgot-password",
      actorType: "platform_admin",
      actorId: admin.id,
      ip,
      reason: delivery.retryable ? "retryable" : "rejected",
    });
    await createPlatformAuditLog({
      actorId: admin.id,
      actorEmail: admin.email,
      action: PLATFORM_AUDIT_ACTIONS.PLATFORM_PASSWORD_RECOVERY_DELIVERY_FAILED,
      entityType: "platform_admin",
      entityId: admin.id,
      ipAddress: ip,
      details: { delivered: false },
    });
    await ensureMinimumResponseTime(startedAt);
    return { success: true };
  }

  await createPlatformAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    action: PLATFORM_AUDIT_ACTIONS.PLATFORM_PASSWORD_RECOVERY_REQUESTED,
    entityType: "platform_admin",
    entityId: admin.id,
    ipAddress: ip,
    details: { delivered: true, expiresInMinutes: 15 },
  });
  recordSecurityEvent({
    event: "platform.password_recovery_requested",
    outcome: "success",
    route: "/platform/forgot-password",
    actorType: "platform_admin",
    actorId: admin.id,
    ip,
  });

  await ensureMinimumResponseTime(startedAt);
  return { success: true };
}

/**
 * Complete a recovery. Validates the token, consumes it atomically, replaces
 * only the password hash, increments tokenVersion and revokes every existing
 * platform session. MFA columns are never written. No session is issued.
 */
export async function completePlatformPasswordRecovery(input: {
  token: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<PlatformRecoveryActionResult> {
  const token = typeof input?.token === "string" ? input.token.trim() : "";
  const newPassword = typeof input?.newPassword === "string" ? input.newPassword : "";
  const confirmPassword =
    typeof input?.confirmPassword === "string" ? input.confirmPassword : "";

  if (!token || token.length < 32 || token.length > 256) {
    return { success: false, error: PLATFORM_RECOVERY_INVALID_LINK_MESSAGE };
  }
  if (!newPassword || !confirmPassword) {
    return { success: false, error: "All password fields are required." };
  }
  if (newPassword !== confirmPassword) {
    return { success: false, error: "New passwords do not match." };
  }
  const policyError = validatePasswordPolicy(newPassword);
  if (policyError) return { success: false, error: policyError };

  const ip = await currentIp();
  if (ip) {
    const limit = await consumeRateLimit(
      "platform_recovery:submit_ip",
      ip,
      RATE_LIMITS.platformRecoverySubmitIp
    );
    if (!limit.allowed) return throttled(limit.retryAfterSeconds);
  }

  const tokenHash = hashPlatformRecoveryToken(token);
  const now = new Date();

  let outcome:
    | { status: "ok"; adminId: string; email: string; fullName: string }
    | { status: "invalid" } = { status: "invalid" };

  try {
    outcome = await db.$transaction(async (tx) => {
      const record = await tx.platformPasswordResetToken.findUnique({
        where: { tokenHash },
        include: {
          platformAdmin: {
            select: {
              id: true,
              email: true,
              fullName: true,
              status: true,
              mfaEnabled: true,
            },
          },
        },
      });
      if (!record) return { status: "invalid" as const };
      if (record.usedAt) return { status: "invalid" as const };
      if (record.expiresAt.getTime() <= now.getTime()) return { status: "invalid" as const };
      if (record.platformAdmin.status !== "active") return { status: "invalid" as const };

      const hashedPassword = await hashPlatformPassword(newPassword);

      // Atomic single use: only the first concurrent caller updates the row.
      const consumed = await tx.platformPasswordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) return { status: "invalid" as const };

      await tx.platformSuperAdmin.update({
        where: { id: record.platformAdminId },
        data: {
          passwordHash: hashedPassword,
          forcePasswordReset: false,
          passwordPolicyVersion: 1,
          tokenVersion: { increment: 1 },
          // MFA columns are deliberately absent: recovery must never remove,
          // reset or weaken a second factor or its recovery codes.
        },
      });

      // Every other outstanding link for this account dies with this reset.
      await tx.platformPasswordResetToken.updateMany({
        where: { platformAdminId: record.platformAdminId, usedAt: null },
        data: { usedAt: now },
      });

      return {
        status: "ok" as const,
        adminId: record.platformAdmin.id,
        email: record.platformAdmin.email,
        fullName: record.platformAdmin.fullName,
      };
    });
  } catch (error) {
    if (!isMissingRecoveryTable(error)) throw error;
    console.error("[PLATFORM] Recovery token store is unavailable (migration missing).");
    return {
      success: false,
      error: "Password recovery is temporarily unavailable. Please try again later.",
    };
  }

  if (outcome.status === "invalid") {
    recordSecurityEvent({
      event: "platform.password_recovery_failed",
      outcome: "blocked",
      route: "/platform/reset-password",
      ip,
      reason: "invalid_token",
    });
    return { success: false, error: PLATFORM_RECOVERY_INVALID_LINK_MESSAGE };
  }

  // Server-side revocation: tokenVersion was bumped and every registered
  // platform session row is revoked. No new session is created.
  await revokeAllUserSessions("platform", outcome.adminId, "password_recovery");

  await createPlatformAuditLog({
    actorId: outcome.adminId,
    actorEmail: outcome.email,
    action: PLATFORM_AUDIT_ACTIONS.PLATFORM_PASSWORD_RECOVERY_COMPLETED,
    entityType: "platform_admin",
    entityId: outcome.adminId,
    ipAddress: ip,
    details: { sessionsRevoked: true, mfaPreserved: true },
  });
  recordSecurityEvent({
    event: "platform.password_recovery_completed",
    outcome: "success",
    route: "/platform/reset-password",
    actorType: "platform_admin",
    actorId: outcome.adminId,
    ip,
  });

  // Security notification. Best effort: the password is already changed and the
  // message never contains the password or any token.
  const notice = platformPasswordChangedEmail({
    fullName: outcome.fullName,
    changedAt: now,
  });
  await sendTransactionalEmail({
    to: outcome.email,
    ...notice,
    tag: "platform_password_changed",
  });

  return { success: true };
}