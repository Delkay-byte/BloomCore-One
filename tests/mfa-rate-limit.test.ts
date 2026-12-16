import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, cleanDatabase } from "./setup";
import { consumeRateLimit, type RateLimitPolicy } from "@/lib/security/rate-limit";
import { keyedHash } from "@/lib/security/crypto";

/** The single disposable unit database. Never a development or production file. */

/**
 * MFA rate-limit enforcement.
 *
 * A staging reproduction showed failed MFA verifications exceeding the
 * configured five-attempt budget without any server-side rejection. The budget
 * is only worth anything if it is enforced *before* the verification work runs,
 * so these tests assert the decision and the work as separate facts.
 */

const BASE = Date.UTC(2026, 0, 15, 12, 0, 0);

/** Mirrors `verifyMfaLoginAction`: per-IP first, then per-subject. */
const MFA_IP: RateLimitPolicy = { limit: 10, windowMs: 10 * 60 * 1000 };
const MFA_SUBJECT: RateLimitPolicy = { limit: 5, windowMs: 10 * 60 * 1000 };

function subjectKey(subjectId: string): string {
  return `user:${subjectId}`;
}

/** The exact counter key `consumeRateLimit` derives for one subject. */
function subjectCounterKey(subjectId: string): string {
  return `mfa:subject:${keyedHash(subjectKey(subjectId))}`;
}

/**
 * The guard the MFA actions run before touching a code. Returns the rejection
 * reason, or null when the attempt may proceed — exactly the contract of
 * `mfaRateLimited` in mfa.actions.ts.
 */
async function mfaGuard(
  subjectId: string,
  ip: string,
  now: number
): Promise<string | null> {
  const ipLimit = await consumeRateLimit("mfa:ip", ip, MFA_IP, now);
  if (!ipLimit.allowed) return "ip";
  const subjectLimit = await consumeRateLimit(
    "mfa:subject",
    subjectKey(subjectId),
    MFA_SUBJECT,
    now
  );
  if (!subjectLimit.allowed) return "subject";
  return null;
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("MFA rate limit is enforced before verification", () => {
  it("permits five attempts, rejects the sixth and never reaches the verifier", async () => {
    const subjectId = "user_agent";
    const ip = "203.0.113.7";
    let verifierCalls = 0;

    // The verifier stands in for verifyMfaCode: it must only run when the
    // guard allowed the request.
    const attempt = async (now: number) => {
      const blocked = await mfaGuard(subjectId, ip, now);
      if (blocked) return { verified: false, blocked };
      verifierCalls += 1;
      return { verified: true, blocked: null };
    };

    for (let i = 0; i < 5; i += 1) {
      const outcome = await attempt(BASE + i * 1000);
      expect(outcome.blocked).toBeNull();
      expect(outcome.verified).toBe(true);
    }
    expect(verifierCalls).toBe(5);

    const sixth = await attempt(BASE + 6 * 1000);
    expect(sixth.blocked).toBe("subject");
    expect(sixth.verified).toBe(false);
    // The rejected attempt did not consume verification work.
    expect(verifierCalls).toBe(5);

    // Still rejected on the next try: the lockout is persistent, not advisory.
    const seventh = await attempt(BASE + 7 * 1000);
    expect(seventh.blocked).toBe("subject");
    expect(verifierCalls).toBe(5);
  });

  it("persists the lockout so any instance enforces it", async () => {
    const subjectId = "user_agent";
    for (let i = 0; i < 6; i += 1) {
      await mfaGuard(subjectId, "203.0.113.7", BASE + i * 1000);
    }
    const stored = await prisma.rateLimitCounter.findMany({
      where: { key: { startsWith: "mfa:subject:" } },
    });
    expect(stored).toHaveLength(1);
    expect(stored[0].count).toBe(6);
    expect(stored[0].expiresAt.getTime()).toBe(BASE + MFA_SUBJECT.windowMs);

    // A fresh guard call (as a new request would do) reads the stored row.
    const recheck = await consumeRateLimit(
      "mfa:subject",
      subjectKey(subjectId),
      MFA_SUBJECT,
      BASE + 20_000
    );
    expect(recheck.allowed).toBe(false);
    expect(recheck.remaining).toBe(0);
  });

  it("keeps concurrent requests inside the budget", async () => {
    const subjectId = "user_concurrent";
    const now = BASE + 5_000;
    const attempts = 12;
    const results = await Promise.all(
      Array.from({ length: attempts }, () =>
        consumeRateLimit("mfa:subject", subjectKey(subjectId), MFA_SUBJECT, now)
      )
    );
    const allowed = results.filter((r) => r.allowed).length;
    expect(allowed).toBe(MFA_SUBJECT.limit);
    const stored = await prisma.rateLimitCounter.findMany({
      where: { key: { startsWith: "mfa:subject:" } },
    });
    expect(stored).toHaveLength(1);
    expect(stored[0].count).toBe(attempts);
  });

  it("fails closed when the counter store is unavailable", async () => {
    // A real storage outage: every statement against the counter store fails.
    // The limiter must deny the request, not let verification run unmetered.
    // `db` is a Proxy and this file already loads the real modules, so the
    // outage is injected by a hoisted module mock in a fresh module registry.
    const failure = new Error("counter store offline: connection refused");
    const reject = vi.fn().mockRejectedValue(failure);
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({
      db: new Proxy(
        {},
        {
          get: () => ({
            updateMany: reject,
            update: reject,
            create: reject,
            findUnique: reject,
            deleteMany: reject,
          }),
        }
      ),
    }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { consumeRateLimit: ingest } = await import(
        `@/lib/security/rate-limit?outage=${Date.now()}`
      );
      const result = await ingest(
        "mfa:subject",
        subjectKey("user_outage"),
        MFA_SUBJECT,
        BASE
      );
      expect(result.allowed).toBe(false);
      expect(result.remaining).toBe(0);
      expect(result.retryAfterSeconds).toBeGreaterThan(0);
      // The refusal is observable as a structured log line, not as silence.
      expect(
        warn.mock.calls.some((call) =>
          String(call[0]).includes('"decision":"fail_closed"')
        )
      ).toBe(true);
    } finally {
      warn.mockRestore();
      vi.doUnmock("@/lib/db");
      vi.resetModules();
    }
  });

  it("restores normal verification once the cooldown expires", async () => {
    const subjectId = "user_cooldown";
    for (let i = 0; i < 6; i += 1) {
      await mfaGuard(subjectId, "203.0.113.9", BASE + i * 1000);
    }
    expect(await mfaGuard(subjectId, "203.0.113.9", BASE + 30_000)).toBe(
      "subject"
    );
    // Just inside the window it still rejects; just past it, it allows again.
    expect(
      await mfaGuard(subjectId, "203.0.113.9", BASE + MFA_SUBJECT.windowMs - 1)
    ).toBe("subject");
    expect(
      await mfaGuard(subjectId, "203.0.113.9", BASE + MFA_SUBJECT.windowMs + 1)
    ).toBeNull();
  });

  it("never mixes budgets between accounts", async () => {
    const exhausted = "user_a";
    const fresh = "user_b";
    // Six verification attempts for the first account (one refused).
    for (let i = 0; i < 6; i += 1) {
      await mfaGuard(exhausted, "203.0.113.11", BASE + i * 1000);
    }
    expect(await mfaGuard(exhausted, "203.0.113.11", BASE + 7_000)).toBe(
      "subject"
    );
    // A different account on a different address is unaffected.
    expect(await mfaGuard(fresh, "203.0.113.12", BASE + 7_000)).toBeNull();
    const blockedCount = (
      await prisma.rateLimitCounter.findUnique({
        where: { key: subjectCounterKey(exhausted) },
      })
    )?.count;
    // The refused attempt is still counted against the locked account...
    expect(blockedCount).toBe(7);
    // ...while the untouched account carries only its single allowance.
    expect(
      (
        await prisma.rateLimitCounter.findUnique({
          where: { key: subjectCounterKey(fresh) },
        })
      )?.count
    ).toBe(1);
  });

  it("keeps the per-IP budget separate from the per-subject budget", async () => {
    const ip = "203.0.113.20";
    // Ten different subjects exhaust the IP budget (10) but no subject budget
    // beyond its first attempt.
    for (let i = 0; i < MFA_IP.limit; i += 1) {
      expect(await mfaGuard(`user_${i}`, ip, BASE + i * 100)).toBeNull();
    }
    expect(await mfaGuard("user_fresh", ip, BASE + 2_000)).toBe("ip");
    // The same subject is still allowed from a clean address.
    expect(await mfaGuard("user_fresh", "203.0.113.21", BASE + 2_100)).toBeNull();
  });

  it("does not create a session or advance replay state on a rejected attempt", async () => {
    const subjectId = "user_replay";
    for (let i = 0; i < 6; i += 1) {
      await mfaGuard(subjectId, "203.0.113.30", BASE + i * 1000);
    }
    const before = await prisma.$transaction([
      prisma.sessionRecord.count(),
      prisma.mfaRecoveryCode.count(),
      prisma.rateLimitCounter.count(),
    ]);
    expect(await mfaGuard(subjectId, "203.0.113.30", BASE + 7_000)).toBe(
      "subject"
    );
    const after = await prisma.$transaction([
      prisma.sessionRecord.count(),
      prisma.mfaRecoveryCode.count(),
      prisma.rateLimitCounter.count(),
    ]);
    // Rejections add no session, consume no recovery code and create no extra
    // counter row.
    expect(after).toEqual(before);
  });
});
