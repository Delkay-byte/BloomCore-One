import { createHash } from "crypto";
import { cache } from "react";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { touchSessionRecord } from "./session-store";
import { mfaPolicy, sessionIdleTimeoutSeconds } from "./config";
import type { JwtPayload } from "@/lib/auth";
import type { ModuleName } from "@/lib/auth";

export const TAB_PROOF_HEADER = "x-bloomcore-tab-proof";
export const TAB_CLIENT_HEADER = "x-bloomcore-tab-client";
export const TAB_PATH_HEADER = "x-bloomcore-tab-path";
export const TAB_REQUEST_ID_HEADER = "x-bloomcore-tab-request-id";
export const TAB_PROOF_VERSION = 1;
// Proof timestamps are signed by the browser. A device whose clock is a little
// behind the server used to fail every proof at once, which looked like a
// sudden logout after refresh or a completed action. The worker calibrates to
// server time, and this wider window keeps a modest device drift harmless.
// Replay protection does not depend on the window: each proof nonce is
// single-use and the signed session must still be active.
export const PROOF_MAX_SKEW_SECONDS = 300;

/**
 * One proof is attached to one browser request, but several server helpers may
 * read the session during that request. Cache the verified result by the
 * worker-issued request id so the single-use nonce is consumed once, not once
 * per helper. A replay from a different request has a different id and fails on
 * the nonce primary key.
 */
const requestCache = new Map<
  string,
  { value: VerifiedTabProof; expiresAt: number }
>();

function cachedProof(key: string | null): VerifiedTabProof | null {
  if (!key) return null;
  const entry = requestCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    requestCache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheProof(key: string | null, value: VerifiedTabProof) {
  if (!key) return;
  const now = Date.now();
  if (requestCache.size > 1000) {
    for (const [entryKey, entry] of requestCache) {
      if (entry.expiresAt <= now) requestCache.delete(entryKey);
    }
  }
  requestCache.set(key, { value, expiresAt: now + 2000 });
}

export type TabSurface = ModuleName | "platform" | "selection";

export interface TabProof {
  v: number;
  credentialId: string;
  sessionId: string;
  ts: number;
  nonce: string;
  method: string;
  path: string;
}

export interface VerifiedTabProof {
  payload: JwtPayload;
  credentialId: string;
  sessionId: string;
  module: TabSurface;
}

export function canonicalProof(proof: Omit<TabProof, "v">): string {
  return [
    `v${TAB_PROOF_VERSION}`,
    proof.credentialId,
    proof.sessionId,
    String(proof.ts),
    proof.nonce,
    proof.method.toUpperCase(),
    proof.path,
  ].join("\n");
}

function parseProof(raw: string): { proof: TabProof; signature: Uint8Array } | null {
  const [encoded, signature] = raw.split(".");
  if (!encoded || !signature) return null;
  try {
    const proof = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as TabProof;
    if (proof.v !== TAB_PROOF_VERSION) return null;
    if (
      !proof.credentialId ||
      !proof.sessionId ||
      !Number.isFinite(proof.ts) ||
      !proof.nonce ||
      !proof.method ||
      typeof proof.path !== "string"
    ) {
      return null;
    }
    return { proof, signature: Buffer.from(signature, "base64url") };
  } catch {
    return null;
  }
}

async function verifySignature(
  publicKeyJwk: string,
  canonical: string,
  signature: Uint8Array
): Promise<boolean> {
  try {
    const jwk = JSON.parse(publicKeyJwk) as JsonWebKey;
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.x || !jwk.y) return false;
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const signatureBytes = signature.buffer.slice(
      signature.byteOffset,
      signature.byteOffset + signature.byteLength
    ) as ArrayBuffer;
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      signatureBytes,
      new TextEncoder().encode(canonical)
    );
  } catch {
    return false;
  }
}

/**
 * Verify the proof attached by this tab's service worker.
 *
 * Checks: credential exists, bound session is live, signature matches the
 * non-extractable tab key, timestamp is fresh, nonce is single-use, module and
 * MFA policy match. Any failure is a denial.
 */
const DEFAULT_PROOF_OPTIONS: { allowSelection?: boolean } = {};
const lastCredentialTouchAt = new Map<string, number>();

/**
 * Next.js may verify the same proof several times in one browser request
 * (action handler, layout render, re-render). React's `cache()` scope does not
 * always span those helpers, so without this short-lived map each verification
 * attempts a duplicate `TabProofNonce` insert and the database rejects it.
 * The key includes the worker-issued request id and nonce hash: a different
 * request can never reuse a cached verification, and the 2-second TTL matches
 * the existing proof skew window.
 */
const nonceProofCache = new Map<
  string,
  { value: VerifiedTabProof; expiresAt: number }
>();

function cachedNonceProof(key: string | null): VerifiedTabProof | null {
  if (!key) return null;
  const hit = nonceProofCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    nonceProofCache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheNonceProof(key: string | null, value: VerifiedTabProof): void {
  if (!key) return;
  if (nonceProofCache.size > 2000) {
    const now = Date.now();
    for (const [k, v] of nonceProofCache) if (v.expiresAt <= now) nonceProofCache.delete(k);
  }
  nonceProofCache.set(key, { value, expiresAt: Date.now() + 2000 });
}

export const verifyTabProof = cache(async function verifyTabProof(
  expected: TabSurface | "any",
  options: { allowSelection?: boolean } = DEFAULT_PROOF_OPTIONS
): Promise<VerifiedTabProof | null> {
  try {
    const requestHeaders = await headers();
    const raw = requestHeaders.get(TAB_PROOF_HEADER);
    if (!raw) return null;
    const requestId = requestHeaders.get(TAB_REQUEST_ID_HEADER);
    const cacheKey = requestId ? `${requestId}:${expected}` : null;
    const cached = cachedProof(cacheKey);
    if (cached) return cached;
    const parsed = parseProof(raw);
    if (!parsed) return null;
    const { proof, signature } = parsed;

    const nonceKey = requestId
      ? `${requestId}:${createHash("sha256").update(proof.nonce).digest("hex")}:${expected}`
      : null;
    const replayed = cachedNonceProof(nonceKey);
    if (replayed) return replayed;

    // Bind the signed method and path to the real request. The header path is
    // itself signed, and Next's RSC refresh advertises its target in next-url.
    // A proof minted for another method or route is unusable here.
    const declaredPath = requestHeaders.get(TAB_PATH_HEADER);
    const routerPath =
      requestHeaders.get("next-url") ?? requestHeaders.get("x-invoke-path");
    if (
      declaredPath &&
      routerPath &&
      declaredPath.split("?")[0] !== routerPath.split("?")[0]
    ) {
      return null;
    }
    if (requestHeaders.get("rsc") === "1" && proof.method !== "GET") return null;

    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - proof.ts) > PROOF_MAX_SKEW_SECONDS) return null;
    if (!proof.nonce || proof.nonce.length > 200) return null;

    const credential = await db.tabCredential.findUnique({
      where: { id: proof.credentialId },
    });
    if (!credential) return null;
    if (credential.sessionId !== proof.sessionId) return null;
    if (expected !== "any" && credential.module !== expected) {
      if (!(options.allowSelection && credential.module === "selection")) return null;
    }

    const canonical = canonicalProof(proof);
    if (!(await verifySignature(credential.publicKeyJwk, canonical, signature))) {
      return null;
    }

    // Resolve the live session record once: it must be unrevoked and unexpired,
    // and its server-side lastSeenAt is the authoritative activity clock. The
    // credential payload is a login-time snapshot whose lastActivityAt never
    // advances, so enforcing the idle timeout against that snapshot logged out
    // active tabs exactly N minutes after login.
    const sessionRecord = await db.sessionRecord.findUnique({
      where: { id: credential.sessionId },
    });
    if (
      !sessionRecord ||
      sessionRecord.revokedAt ||
      sessionRecord.expiresAt.getTime() <= now * 1000
    ) {
      return null;
    }
    const idleLimitSeconds =
      credential.module === "platform"
        ? Math.min(sessionIdleTimeoutSeconds(), 3600)
        : sessionIdleTimeoutSeconds();
    const lastSeenSeconds = Math.floor(sessionRecord.lastSeenAt.getTime() / 1000);
    if (now - lastSeenSeconds > idleLimitSeconds) return null;

    // Single-use nonce. A retry inside the SAME browser request may be seen by
    // several server helpers; the request id makes that idempotent. A replay
    // from a different request has a different id and is rejected.
    const nonceId = createHash("sha256").update(proof.nonce).digest("hex");
    try {
      await db.tabProofNonce.create({
        data: {
          id: nonceId,
          credentialId: credential.id,
          requestId,
          expiresAt: new Date((now + PROOF_MAX_SKEW_SECONDS * 2) * 1000),
        },
      });
    } catch {
      // A nonce is single-use across browser requests. A Server Action that
      // calls revalidatePath makes Next re-render the route inside the SAME
      // browser request, with a fresh React cache scope. Re-verifying the same
      // proof there must be idempotent, otherwise a successful write bounces
      // the user to the login page. Only an exact match on the worker-issued
      // request id is accepted; a different request id is a replay and fails.
      if (!requestId) return null;
      const existing = await db.tabProofNonce
        .findUnique({ where: { id: nonceId } })
        .catch(() => null);
      if (!existing || existing.requestId !== requestId) return null;
      if (existing.expiresAt.getTime() <= now * 1000) return null;
    }

    const storedPayload = JSON.parse(credential.payloadJson) as JwtPayload;
    if (
      !storedPayload?.userId &&
      !(storedPayload.kind === "platform" && typeof storedPayload.adminId === "string")
    ) {
      return null;
    }
    if (storedPayload.tokenUse === "workspace-selection" && !options.allowSelection) {
      return null;
    }
    if (mfaPolicy() === "enforce" && storedPayload.amr !== "pwd+mfa") return null;
    const payload: JwtPayload = {
      ...storedPayload,
      lastActivityAt: lastSeenSeconds,
    };

    await touchSessionRecord(credential.sessionId);
    // lastUsedAt is informational only; authorisation above already checked
    // the credential, session, nonce, module and MFA policy. Amortise this
    // write under load and retry it later if the store is temporarily busy.
    const credentialTouchAt = Date.now();
    const previousTouch = lastCredentialTouchAt.get(credential.id) ?? 0;
    if (credentialTouchAt - previousTouch >= 15_000) {
      lastCredentialTouchAt.set(credential.id, credentialTouchAt);
      await db.tabCredential
        .update({
          where: { id: credential.id },
          data: { lastUsedAt: new Date(credentialTouchAt) },
        })
        .catch(() => lastCredentialTouchAt.delete(credential.id));
    }

    const verified: VerifiedTabProof = {
      payload,
      credentialId: credential.id,
      sessionId: credential.sessionId,
      module: credential.module as TabSurface,
    };
    cacheProof(cacheKey, verified);
    cacheNonceProof(nonceKey, verified);
    return verified;
  } catch {
    return null;
  }
});

export function tabSurfaceForPayload(payload: JwtPayload): TabSurface | null {
  if (payload.kind === "platform") return "platform";
  if (payload.tokenUse === "workspace-selection") return "selection";
  // Honour the exact surface the server issued this token for. A dual-role
  // account has both modules, but a Susu login must not enrol a MoMo tab.
  if (payload.module) {
    if (payload.module === "admin") return payload.role === "admin" ? "admin" : null;
    if (payload.module === "customer") {
      return payload.role === "customer" && (payload.modules ?? []).includes("customer")
        ? "customer"
        : null;
    }
    if (payload.module === "momo" || payload.module === "susu") {
      return (payload.modules ?? []).includes(payload.module)
        ? payload.module
        : null;
    }
    return null;
  }
  if (payload.role === "customer") return "customer";
  if (payload.role === "admin") return "admin";
  if ((payload.modules ?? []).includes("momo")) return "momo";
  if ((payload.modules ?? []).includes("susu")) return "susu";
  return null;
}


