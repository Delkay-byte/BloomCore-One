import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import bcrypt from "bcryptjs";
import { prisma, cleanDatabase } from "./setup";
import {
  completePlatformPasswordRecovery,
  requestPlatformPasswordRecovery,
} from "@/lib/actions/platform-password-recovery.actions";
import { platformLogin } from "@/lib/actions/platform.actions";
import { clearEmailOutbox, getEmailOutbox } from "@/lib/email/resend";
import { PLATFORM_RECOVERY_TOKEN_TTL_MS, hashPlatformRecoveryToken } from "@/lib/security/platform-recovery";
import { hashPlatformPassword } from "@/lib/platform-auth";

const OLD_PASSWORD = "OldPlatformPass1!";
const NEW_PASSWORD = "NewPlatformPass2!";

function decodeToken(text: string): string {
  const match = text.match(/\/platform\/reset-password\?token=([^\s]+)/);
  if (!match) throw new Error("recovery link missing from email");
  return decodeURIComponent(match[1]);
}

async function makeAdmin(overrides: Record<string, unknown> = {}) {
  return prisma.platformSuperAdmin.create({
    data: {
      email: `operator-${Math.random().toString(36).slice(2)}@bloomcore.test`,
      fullName: "Platform Operator",
      passwordHash: await bcrypt.hash(OLD_PASSWORD, 4),
      status: "active",
      ...overrides,
    },
  });
}

async function requestToken(email: string): Promise<string> {
  const result = await requestPlatformPasswordRecovery(email);
  expect(result).toEqual({ success: true });
  const message = getEmailOutbox()[getEmailOutbox().length - 1];
  return decodeToken(message.text);
}

beforeEach(async () => {
  await cleanDatabase();
  clearEmailOutbox();
  delete process.env.TURNSTILE_ENABLED;
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.TURNSTILE_SITE_KEY;
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  clearEmailOutbox();
});

describe("platform super admin password recovery", () => {
  it("issues a hashed, short-lived token and emails the registered address only", async () => {
    const admin = await makeAdmin();
    const started = Date.now();
    const result = await requestPlatformPasswordRecovery(admin.email.toUpperCase());
    expect(result).toEqual({ success: true });
    expect(Date.now() - started).toBeGreaterThanOrEqual(600);

    const outbox = getEmailOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe(admin.email);
    expect(outbox[0].subject).toContain("MaaCash Platform Super Admin");
    expect(outbox[0].text).toContain("/platform/reset-password?token=");
    const raw = decodeToken(outbox[0].text);
    const link = outbox[0].text.match(/Reset: (\S+)/)?.[1] ?? "";
    expect(new URL(link).pathname).toBe("/platform/reset-password");
    expect(new URL(link).searchParams.get("token")).toBe(raw);
    expect(outbox[0].html).toContain(link);
    expect(raw.length).toBeGreaterThanOrEqual(43);

    const rows = await prisma.platformPasswordResetToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashPlatformRecoveryToken(raw));
    expect(rows[0].tokenHash).not.toBe(raw);
    expect(JSON.stringify(rows)).not.toContain(raw);
    const ttl = rows[0].expiresAt.getTime() - rows[0].createdAt.getTime();
    expect(ttl).toBeGreaterThan(PLATFORM_RECOVERY_TOKEN_TTL_MS - 5000);
    expect(ttl).toBeLessThanOrEqual(PLATFORM_RECOVERY_TOKEN_TTL_MS + 1000);
  });

  it("returns an identical generic response for an unknown address and sends nothing", async () => {
    const started = Date.now();
    const unknown = await requestPlatformPasswordRecovery("nobody@bloomcore.test");
    expect(Date.now() - started).toBeGreaterThanOrEqual(600);
    const admin = await makeAdmin();
    const known = await requestPlatformPasswordRecovery(admin.email);

    expect(unknown).toEqual({ success: true });
    expect(JSON.stringify(unknown)).toBe(JSON.stringify(known));
    expect(getEmailOutbox()).toHaveLength(1);
    expect(await prisma.platformPasswordResetToken.count()).toBe(1);
  });

  it("treats an inactive administrator exactly like an unknown address", async () => {
    const admin = await makeAdmin({ status: "inactive" });
    const result = await requestPlatformPasswordRecovery(admin.email);
    expect(result).toEqual({ success: true });
    expect(getEmailOutbox()).toHaveLength(0);
    expect(await prisma.platformPasswordResetToken.count()).toBe(0);
  });

  it("does not let a tenant user use platform recovery", async () => {
    const tenant = await prisma.businessTenant.create({
      data: { name: "Tenant", code: `T-${Math.random().toString(36).slice(2, 8)}`, status: "active" },
    });
    const user = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: "tenant-owner@bloomcore.test",
        fullName: "Tenant Owner",
        passwordHash: await bcrypt.hash(OLD_PASSWORD, 4),
        role: "admin",
        status: "active",
        emailVerified: true,
      },
    });
    const result = await requestPlatformPasswordRecovery(user.email);
    expect(result).toEqual({ success: true });
    expect(getEmailOutbox()).toHaveLength(0);
    expect(await prisma.platformPasswordResetToken.count()).toBe(0);
    expect(await prisma.passwordResetToken.count()).toBe(0);
  });

  it("generates unpredictable tokens", async () => {
    const admin = await makeAdmin();
    await requestPlatformPasswordRecovery(admin.email);
    const first = decodeToken(getEmailOutbox()[0].text);
    await requestPlatformPasswordRecovery(admin.email);
    const second = decodeToken(getEmailOutbox()[1].text);
    expect(first).not.toBe(second);
    expect(first.length).toBe(43);
    expect(second.length).toBe(43);
    // Reissue invalidates the earlier outstanding link.
    expect(await prisma.platformPasswordResetToken.count()).toBe(1);
  });

  it("rejects an expired token", async () => {
    const admin = await makeAdmin();
    const raw = await requestToken(admin.email);
    await prisma.platformPasswordResetToken.updateMany({
      where: { tokenHash: hashPlatformRecoveryToken(raw) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const result = await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/invalid, expired or already used/);
  });

  it("consumes the token atomically and never allows reuse", async () => {
    const admin = await makeAdmin();
    const raw = await requestToken(admin.email);
    const first = await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    expect(first).toEqual({ success: true });
    const second = await completePlatformPasswordRecovery({
      token: raw,
      newPassword: "ThirdPlatformPass3!",
      confirmPassword: "ThirdPlatformPass3!",
    });
    expect(second.success).toBe(false);
    const stored = await prisma.platformSuperAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    expect(await bcrypt.compare(NEW_PASSWORD, stored.passwordHash)).toBe(true);
    expect(await bcrypt.compare("ThirdPlatformPass3!", stored.passwordHash)).toBe(false);
  });

  it("lets only one of two concurrent submissions consume the token", async () => {
    const admin = await makeAdmin();
    const raw = await requestToken(admin.email);
    const [a, b] = await Promise.all([
      completePlatformPasswordRecovery({ token: raw, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }),
      completePlatformPasswordRecovery({ token: raw, newPassword: "OtherPlatformPass3!", confirmPassword: "OtherPlatformPass3!" }),
    ]);
    expect([a.success, b.success].filter(Boolean)).toHaveLength(1);
    const stored = await prisma.platformSuperAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    const matches = await Promise.all([
      bcrypt.compare(NEW_PASSWORD, stored.passwordHash),
      bcrypt.compare("OtherPlatformPass3!", stored.passwordHash),
    ]);
    expect(matches.filter(Boolean)).toHaveLength(1);
  });

  it("binds a token to its own administrator and cannot change another account", async () => {
    const target = await makeAdmin();
    const other = await makeAdmin();
    const raw = await requestToken(target.email);
    const result = await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    expect(result).toEqual({ success: true });
    const otherRow = await prisma.platformSuperAdmin.findUniqueOrThrow({ where: { id: other.id } });
    expect(await bcrypt.compare(OLD_PASSWORD, otherRow.passwordHash)).toBe(true);
    const targetRow = await prisma.platformSuperAdmin.findUniqueOrThrow({ where: { id: target.id } });
    expect(await bcrypt.compare(NEW_PASSWORD, targetRow.passwordHash)).toBe(true);
  });

  it("rate limits recovery requests per identifier", async () => {
    const admin = await makeAdmin();
    for (let i = 0; i < 3; i += 1) {
      expect(await requestPlatformPasswordRecovery(admin.email)).toEqual({ success: true });
    }
    const blocked = await requestPlatformPasswordRecovery(admin.email);
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/Too many recovery requests/);
  });

  it("requires the security challenge when Turnstile is enabled", async () => {
    vi.stubEnv("TURNSTILE_ENABLED", "true");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret");
    const admin = await makeAdmin();
    const result = await requestPlatformPasswordRecovery(admin.email);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Security verification failed/);
    expect(getEmailOutbox()).toHaveLength(0);
    expect(await prisma.platformPasswordResetToken.count()).toBe(0);
  });

  it("enforces the password policy before consuming the token", async () => {
    const admin = await makeAdmin();
    const raw = await requestToken(admin.email);
    const weak = await completePlatformPasswordRecovery({
      token: raw,
      newPassword: "short",
      confirmPassword: "short",
    });
    expect(weak.success).toBe(false);
    expect(weak.error).toMatch(/12 characters/);
    const mismatch = await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: `${NEW_PASSWORD}x`,
    });
    expect(mismatch.error).toMatch(/do not match/);
    const stored = await prisma.platformSuperAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    expect(await bcrypt.compare(OLD_PASSWORD, stored.passwordHash)).toBe(true);
    // The untouched token still works.
    const ok = await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    expect(ok).toEqual({ success: true });
  });

  it("updates the hash, increments tokenVersion and revokes every platform session", async () => {
    const admin = await makeAdmin({ tokenVersion: 4 });
    const raw = await requestToken(admin.email);
    const expiresAt = new Date(Date.now() + 3600_000);
    await prisma.sessionRecord.createMany({
      data: [
        { id: "session-a", subjectType: "platform", subjectId: admin.id, expiresAt },
        { id: "session-b", subjectType: "platform", subjectId: admin.id, expiresAt },
        { id: "other-session", subjectType: "platform", subjectId: (await makeAdmin()).id, expiresAt },
      ],
    });

    const result = await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    expect(result).toEqual({ success: true });

    const stored = await prisma.platformSuperAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    expect(stored.tokenVersion).toBe(5);
    expect(stored.forcePasswordReset).toBe(false);
    expect(stored.passwordPolicyVersion).toBe(1);
    expect(await bcrypt.compare(NEW_PASSWORD, stored.passwordHash)).toBe(true);

    const revoked = await prisma.sessionRecord.findMany({
      where: { subjectId: admin.id },
      select: { revokedAt: true, revokedReason: true },
    });
    expect(revoked).toHaveLength(2);
    expect(revoked.every((row) => row.revokedAt && row.revokedReason === "password_recovery")).toBe(true);
    const other = await prisma.sessionRecord.findUniqueOrThrow({ where: { id: "other-session" } });
    expect(other.revokedAt).toBeNull();
  });

  it("preserves MFA, its secret and recovery codes untouched", async () => {
    const admin = await makeAdmin({
      mfaEnabled: true,
      mfaSecret: "encrypted-totp-secret",
      mfaRecoveryCodes: JSON.stringify(["code-a", "code-b"]),
      mfaEnrolledAt: new Date("2026-01-02T03:04:05Z"),
      mfaPendingSecretAt: null,
    });
    await prisma.mfaRecoveryCode.create({
      data: { subjectType: "platform", subjectId: admin.id, codeHash: "hash-a" },
    });
    const raw = await requestToken(admin.email);
    const result = await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    expect(result).toEqual({ success: true });
    const stored = await prisma.platformSuperAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    expect(stored.mfaEnabled).toBe(true);
    expect(stored.mfaSecret).toBe("encrypted-totp-secret");
    expect(stored.mfaRecoveryCodes).toBe(JSON.stringify(["code-a", "code-b"]));
    expect(stored.mfaEnrolledAt?.toISOString()).toBe("2026-01-02T03:04:05.000Z");
    expect(await prisma.mfaRecoveryCode.count({ where: { subjectId: admin.id } })).toBe(1);
  });

  it("never creates an authenticated session and leaves the MFA challenge to login", async () => {
    const admin = await makeAdmin({ mfaEnabled: true, mfaSecret: "encrypted-totp-secret" });
    const raw = await requestToken(admin.email);
    await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    expect(await prisma.sessionRecord.count({ where: { subjectId: admin.id } })).toBe(0);
    expect(await prisma.tabCredential.count({ where: { subjectId: admin.id } })).toBe(0);

    const form = new FormData();
    form.set("email", admin.email);
    form.set("password", NEW_PASSWORD);
    const login = await platformLogin(form);
    expect(login).toBeTruthy();
    expect(login && "mfa" in login && login.mfa).toBe("verify");
    expect(login && "mfaToken" in login && typeof login.mfaToken).toBe("string");
    expect(login && "sessionToken" in login ? login.sessionToken : undefined).toBeUndefined();
    expect(await prisma.sessionRecord.count({ where: { subjectId: admin.id } })).toBe(0);
  });

  it("records the request and completion in the platform audit log without secrets", async () => {
    const admin = await makeAdmin();
    const raw = await requestToken(admin.email);
    await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    const logs = await prisma.platformAuditLog.findMany({ where: { entityId: admin.id } });
    const actions = logs.map((row) => row.action);
    expect(actions).toContain("platform.password_recovery_requested");
    expect(actions).toContain("platform.password_recovery_completed");
    const serialised = JSON.stringify(logs);
    expect(serialised).not.toContain(raw);
    expect(serialised).not.toContain(NEW_PASSWORD);
    expect(serialised).not.toContain(hashPlatformRecoveryToken(raw));
  });

  it("does not write tokens or passwords to logs", async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
    const spies = [
      vi.spyOn(console, "log").mockImplementation(capture),
      vi.spyOn(console, "info").mockImplementation(capture),
      vi.spyOn(console, "warn").mockImplementation(capture),
      vi.spyOn(console, "error").mockImplementation(capture),
    ];
    const admin = await makeAdmin();
    const raw = await requestToken(admin.email);
    await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    spies.forEach((spy) => spy.mockRestore());
    const joined = lines.join("\n");
    expect(joined).not.toContain(raw);
    expect(joined).not.toContain(NEW_PASSWORD);
    expect(joined).not.toContain(hashPlatformRecoveryToken(raw));
  });

  it("keeps the generic response and removes the token when the provider fails", async () => {
    vi.stubEnv("EMAIL_TEST_FORCE_PROVIDER", "true");
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("EMAIL_FROM_SECURITY", "MaaCash <security@example.com>");
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("provider down"));
    const admin = await makeAdmin();
    const result = await requestPlatformPasswordRecovery(admin.email);
    expect(result).toEqual({ success: true });
    expect(await prisma.platformPasswordResetToken.count()).toBe(0);
    const logs = await prisma.platformAuditLog.findMany();
    expect(logs.map((row) => row.action)).toContain("platform.password_recovery_delivery_failed");
    expect(getEmailOutbox()).toHaveLength(0);
  });

  it("sends a password-change notification that never contains the new password", async () => {
    const admin = await makeAdmin({ mfaEnabled: true });
    const raw = await requestToken(admin.email);
    await completePlatformPasswordRecovery({
      token: raw,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    const notices = getEmailOutbox().filter((mail) => mail.tag === "platform_password_changed");
    expect(notices).toHaveLength(1);
    expect(notices[0].to).toBe(admin.email);
    expect(notices[0].text).not.toContain(NEW_PASSWORD);
    expect(notices[0].text).not.toContain(raw);
    expect(notices[0].text).toContain("MFA settings and recovery codes are unchanged");
  });

  it("returns the same failure for malformed and unknown tokens without a database write", async () => {
    const admin = await makeAdmin();
    const short = await completePlatformPasswordRecovery({
      token: "too-short",
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    const unknown = await completePlatformPasswordRecovery({
      token: "a".repeat(43),
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    expect(short.error).toBe(unknown.error);
    const stored = await prisma.platformSuperAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    expect(await bcrypt.compare(OLD_PASSWORD, stored.passwordHash)).toBe(true);
  });

  it("keeps the existing authenticated change-password hash mechanism", async () => {
    const hash = await hashPlatformPassword(NEW_PASSWORD);
    expect(await bcrypt.compare(NEW_PASSWORD, hash)).toBe(true);
    expect(hash.startsWith("$2")).toBe(true);
  });
});
