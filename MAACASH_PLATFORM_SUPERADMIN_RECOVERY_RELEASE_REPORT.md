# MaaCash Platform Super Admin Password Recovery — Release Report

Date: 2026-11-29 (UTC)
Repository: `Delkay-byte/BloomCore-One`
Production host: `https://maacash.bloomcoretech.com`
Platform login: `https://maacash.bloomcoretech.com/platform/login`

## 1. Status summary

| Area | Classification | Evidence |
| --- | --- | --- |
| Recovery routes, token model, email templates, audit, rate limits, MFA preservation | **IMPLEMENTED AND TESTED** | Code + 21 dedicated tests + full SQLite/PostgreSQL/browser gates |
| Additive PostgreSQL migration and rehearsal | **IMPLEMENTED AND TESTED** | Disposable PostgreSQL 18.4 rehearsal, 79 migrations, existing admin/MFA row preserved |
| Application code on the canonical production host | **PARTIAL — LIVE, DEPLOY RECORD CONFLICTS** | Merged routes answer 200 with `no-store`/`noindex`/`no-referrer`; Render's GitHub deployment status for the merge reports `failure` |
| Production database migration | **NOT COMPLETED — BLOCKED** | No `DATABASE_URL`/`DIRECT_URL` and no Render API access in this session; production probe proves the token table is absent |
| Live email delivery and end-to-end recovery | **NOT COMPLETED — BLOCKED** | Depends on the migration; owner access has not yet been restored |

**The owner cannot complete recovery yet.** The code is live, but the production database still lacks `PlatformPasswordResetToken`. The request endpoint fails closed with the generic message and sends no email. The one operator action needed is in section 10.

## 2. Implementation

- Branch: `feat/platform-superadmin-password-recovery`
- Implementation commit: `d20c85d888b374d9d3616f30c700878f87c81f0b`
- Pull request: https://github.com/Delkay-byte/BloomCore-One/pull/72 (merged 2026-11-29T00:08:49Z)
- Merge commit on `main`: `48a64770218a99172b8e4d06ff43fafed730befc`
- Routes:
  - `GET/POST /platform/forgot-password` (public)
  - `GET/POST /platform/reset-password` (public)
  - `GET /platform/login` now shows **Forgot password?**
- The pre-existing MFA break-glass module `src/lib/actions/platform-recovery.actions.ts` was deliberately left untouched; the new flow lives in `src/lib/actions/platform-password-recovery.actions.ts`.

## 3. Token storage and expiry design

- Model `PlatformPasswordResetToken` in both `prisma/schema.prisma` (SQLite) and `prisma/schema-pg.prisma` (PostgreSQL): `id`, `platformAdminId`, `tokenHash` (unique), `expiresAt`, `usedAt`, `createdAt`; indexes on `platformAdminId` and `expiresAt`; FK to `PlatformSuperAdmin` with `ON DELETE CASCADE`.
- Token = `randomBytes(32).toString("base64url")` (256 bits, 43 URL-safe characters). Only `SHA-256(token)` is stored; plaintext exists only in the email link.
- TTL = 15 minutes (`PLATFORM_RECOVERY_TOKEN_TTL_MS`). Single use enforced by an atomic conditional `updateMany` inside a transaction; reissue deletes every earlier outstanding token, and successful completion invalidates all remaining tokens for that administrator.
- Links are built from `appBaseUrl()` (configured canonical origin), never from the request `Host` header.
- Pages send `Cache-Control: no-store, max-age=0`; recovery pages also send `X-Robots-Tag: noindex, nofollow, noarchive` and `Referrer-Policy: no-referrer`. After success the raw token is removed from the URL with `history.replaceState`.
- The token is never written to audit rows, security events, application logs, browser storage, analytics or error messages.

## 4. Email provider verification

- Existing transactional path: `sendTransactionalEmail` in `src/lib/email/resend.ts` (Resend HTTPS API, 10 s timeout, recipient data never logged).
- New templates in `src/lib/email/templates.ts`:
  - `platformPasswordResetEmail` — subject “Reset your MaaCash Platform Super Admin password”; identifies MaaCash/BloomCore; 15-minute link; says the request can be ignored; no temporary password, internal ID or secret.
  - `platformPasswordChangedEmail` — post-reset notification; no password or token.
- The request action claims only that instructions *will be sent*; it never reports provider acceptance. A provider rejection deletes the token, writes a delivery-failure audit row and still returns the generic response.
- Provider configuration could not be exercised against production because the migration is missing (no token can be created). Delivery remains **unverified live**.

## 5. Rate-limit configuration (`src/lib/security/config.ts`)

| Policy | Limit | Window |
| --- | --- | --- |
| `platformRecoveryIp` | 5 requests | 15 minutes |
| `platformRecoveryIdentifier` | 3 requests | 15 minutes |
| `platformRecoverySubmitIp` | 10 reset submissions | 15 minutes |

Turnstile action `platform_password_reset` protects the request form when Turnstile is enabled. The identifier budget is consumed only after the challenge, so an attacker cannot exhaust a victim's budget without solving it. Unknown, inactive and ineligible addresses always receive the same body and are padded to a minimum 650 ms response time.

## 6. Password policy results

The reset form applies the existing platform policy: minimum 12 characters with at least one uppercase letter, one lowercase letter, one number and one symbol. Validation runs before the token is consumed, so a weak password cannot burn a link. Password hashing uses the existing platform hash helper; no hash algorithm was changed.

## 7. Session revocation and MFA preservation

- On success the transaction updates only `passwordHash`, `forcePasswordReset`, `passwordPolicyVersion` and increments `tokenVersion`. It never writes `mfaEnabled`, the TOTP secret, recovery codes, enforcement policy, status or permissions.
- After commit, `revokeAllUserSessions("platform", adminId, "password_recovery")` removes every platform session; other administrators are unaffected.
- No platform session or trusted-device mark is issued by the reset. Sign-in afterwards still requires the normal MFA challenge.
- Evidence: dedicated tests assert the old hash no longer verifies, `tokenVersion` increments, platform sessions are gone, a second administrator's session survives, MFA columns are byte-for-byte unchanged, and `platformLogin` still returns `mfa: "verify"` with an MFA token.

## 8. Migration results

Migration: `prisma/migrations/20270112_platform_password_recovery/migration.sql` — additive only (new table, unique `tokenHash` index, `platformAdminId`/`expiresAt` indexes, cascade FK). No existing table, column, admin hash or MFA value is altered.

Rehearsal on disposable PostgreSQL 18.4:

- Baseline chain applied (79 migrations total including the new one).
- An existing `PlatformSuperAdmin` row with `passwordPolicyVersion = 7`, `tokenVersion = 9` and populated MFA fields was inserted before the new migration; after applying it the row was unchanged.
- New table, unique/lookup indexes and FK (`ON DELETE CASCADE`) verified; `migrate status` reported up to date.
- `npm run test:pg` on a second disposable database applied the full chain from empty and passed 15 files / 61 tests.
- **Production:** not applied. A controlled fake-token reset on `https://maacash.bloomcoretech.com/platform/reset-password` returned “Password recovery is temporarily unavailable. Please try again later.”, the exact fail-closed message used when the table is missing (Prisma `P2021`). This independently confirms the production table does not exist.

## 9. Tests and CI

Local:

- `tests/platform-password-recovery.test.ts`: 21 tests passed.
- Full SQLite suite: 190 files / 2191 tests passed (333 s).
- PostgreSQL suite: 15 files / 61 tests passed after applying the migration chain.
- `npm run typecheck`: passed. ESLint on changed files: passed. `npm run build`: passed; `/platform/forgot-password` and `/platform/reset-password` emitted as dynamic routes.
- Mobile Playwright: existing 21 tests passed; new `e2e/platform-password-recovery.spec.ts` 3 tests passed (entry point, generic unknown-address response, missing-token state).

CI on PR #72: run https://github.com/Delkay-byte/BloomCore-One/actions/runs/46204233159 — all 6 required checks passed:

- SQLite generate, lint, typecheck, tests and build — 8 m 28 s
- PostgreSQL migration rehearsal and integration tests — 2 m 50 s
- Mobile browser and offline-shell tests — 3 m 53 s
- Secret scan — 12 s
- CodeQL — 3 m 02 s
- Dependency review and lockfile-aware audit — 34 s

Merge was a normal merge commit; no protection bypass.

## 10. Production deployment and live verification

- Canonical host health: `GET /api/health` → 200.
- `GET /platform/forgot-password` → 200, `Cache-Control: no-store, max-age=0`, `X-Robots-Tag: noindex, nofollow, noarchive`, `Referrer-Policy: no-referrer`, heading present.
- `GET /platform/reset-password` → 200, missing-token state present.
- `GET /platform/login` contains the `/platform/forgot-password` link.
- GitHub deployment record: id `8137612238`, environment `main - maacash`, commit `48a6477`, Render service `srv-dbp4j98m7kps739qgie0`, deploy `dep-dc5mq4t9el5s73crm2s0`.
- Render posted status **failure** at `2026-11-29T00:26:43Z`, while the canonical host continued serving the merged code at 00:28 and 00:31 UTC. Without Render dashboard/API access the cause of the contradictory status could not be established; the deployment is therefore recorded as PARTIAL rather than claimed as a clean success.
- No database credentials, Render API key, email-provider key or dashboard session were available in this environment (the previously revoked Render key was not reused and no secret was requested from the owner).

### Exact operator action required (blocker)

Run from the repository on `main` (`48a6477`), with the production PostgreSQL URLs already used by Render:

```
DATABASE_URL="<pooled production URL>" DIRECT_URL="<direct production URL>" \
  npx prisma migrate deploy --config prisma.pg.config.ts
npx prisma migrate status --config prisma.pg.config.ts
```

Or, to also regenerate the client and rebuild:

```
DATABASE_URL="…" DIRECT_URL="…" JWT_SECRET="…" node scripts/prepare-deploy.mjs
```

The migration is additive and contains no data changes. After it succeeds, the existing live code can send recovery email without another application deploy.

## 11. Remaining limitations

- Production migration is not applied; recovery is unusable until the operator action above succeeds.
- Live email delivery, live single-use/expiry behaviour, live session revocation and live MFA re-challenge could not be verified because no valid token can exist yet.
- Render's deployment status contradicts the served code; confirm the deploy in the Render dashboard before relying on rollback history.
- The reset route has no Turnstile (rate limit only), matching the design that Turnstile guards the request step; this is documented rather than changed at release time.
- Tokens live 15 minutes; the owner must use the newest email because reissue invalidates earlier links.

## 12. What the owner must do (after the migration succeeds)

1. Open `https://maacash.bloomcoretech.com/platform/login`.
2. Select **Forgot password?**.
3. Enter the email address registered on the platform administrator account and submit once.
4. Wait for the generic confirmation, then open the email titled “Reset your MaaCash Platform Super Admin password” (check spam).
5. Open the link within 15 minutes; use only the newest email if more than one arrives.
6. Set a new password of at least 12 characters with uppercase, lowercase, a number and a symbol, then confirm it.
7. Select **Return to Platform Sign In** (the page never signs you in automatically).
8. Sign in with the new password.
9. Complete the normal MFA/TOTP challenge (or a recovery code); all older platform sessions have already been revoked.

If no email arrives, confirm the migration status first, then retry after the 15-minute request window; do not reuse an older link.

## 13. Security notes

- No universal token, shared code, hardcoded password, backdoor or unauthenticated database-password update route was added.
- Tenant users cannot invoke platform recovery; only active `PlatformSuperAdmin` rows with a matching normalised email are eligible.
- Inactive, unknown and ineligible accounts are indistinguishable in body, status and timing.
- Audit rows for request, completion and delivery failure contain no token, hash, password or provider body.
- No secret was printed in this report or committed to the repository.