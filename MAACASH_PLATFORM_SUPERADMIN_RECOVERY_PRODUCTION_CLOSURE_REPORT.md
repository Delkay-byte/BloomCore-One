# MaaCash Platform Super Admin Password Recovery — Production Closure Report

Date: 2026-11-29 (UTC)
Repository: `Delkay-byte/BloomCore-One`
Production host: `https://maacash.bloomcoretech.com`
Platform login: `https://maacash.bloomcoretech.com/platform/login`

## Verdict

**AMBER — production unblocked; owner reset and MFA re-challenge pending.**

The additive recovery migration is applied to the production Neon database, the recovery token table, indexes and foreign key are present, schema drift is empty, and a live recovery request for the registered owner address was accepted by Resend and reported as `delivered`. The owner can now use the emailed link. The final reset, session-revocation observation and MFA sign-in cannot be completed without the owner opening the link and entering a new password; those items are recorded as pending, not claimed as verified.

## 1. Status summary

| Area | Classification | Evidence |
| --- | --- | --- |
| Canonical Render service and production database identity | **VERIFIED** | Service `maacash` (`srv-dbnaciff3r2c7382tjgg`), custom domain verified, Neon `neondb` PostgreSQL 18.7, pooled and direct URLs resolve to the same database |
| Pre-migration backup | **VERIFIED — WITH LIMITATION** | Custom-format dump 962,364 bytes, SHA-256 `33F5E61EA52DA48E13A1FF21BD2D526313E2AF77B29004BE43A1469DF825F6DD`, 1,249 archive entries; public schema restored into disposable PostgreSQL with 156 tables, 1 platform admin, 78 migrations and 2 tenants |
| Production migration `20270112_platform_password_recovery` | **DEPLOYED AND LIVE-VERIFIED** | Applied `2026-11-29T08:29:55.846Z`; 79/79 migrations; `prisma migrate status` up to date; `prisma migrate diff` reports no difference |
| Existing admin password hash and MFA state | **VERIFIED UNCHANGED** | 1 platform admin; bcrypt hash length 60; `mfaEnabled = true`; `tokenVersion = 2`; `updatedAt = 2026-11-18T12:04:52.203Z` |
| Live recovery request and email delivery | **DEPLOYED AND LIVE-VERIFIED** | Token row created `08:35:10.469Z`, expires `08:50:10.217Z`; audit `delivered: true`; Resend message `01a22671-a11b-789c-9251-f618567139f0` reports `last_event = delivered` at `08:35:10.885Z` |
| Owner reset and live password replacement | **PENDING — OWNER ACTION** | At `08:43Z` the token was unused, the password hash was unchanged, `tokenVersion` remained 2 and `updatedAt` remained 2026-11-18 |
| Live session revocation and MFA sign-in | **PENDING — OWNER ACTION** | Covered by automated tests, but cannot be observed live until the owner completes the reset and signs in |
| GitHub deployment record `8137612238` | **RESOLVED — OBSOLETE NON-CANONICAL RECORD** | It targets `maacash-9125.onrender.com` and retired service `srv-dbp4j98m7kps739qgie0` (now 404), not the canonical `maacash` service, whose deploy for the same commit completed successfully |

## 2. Canonical service and database identity

- Render account contains exactly one production MaaCash web service: `maacash`, id `srv-dbnaciff3r2c7382tjgg`, branch `main`, auto-deploy enabled, status not suspended, Render URL `https://maacash.onrender.com`.
- `maacash.bloomcoretech.com` is listed on that service as a **verified** custom domain.
- The current live deploy is `dep-dc5nbe0jo6nc73d1niv0` for `32f21848bb200c11d7a9497ad58fa67d88279c55` (`main`), created `2026-11-29T00:45:44Z`, finished `2026-11-29T00:48:35Z`.
- No Render Postgres database exists in the account. The application uses Neon: database `neondb`, PostgreSQL 18.7, owner `neondb_owner`.
- `DATABASE_URL` is the pooled endpoint; `DIRECT_URL` is the direct endpoint. Both carry the same Neon endpoint prefix and the same database name, and both reported the same database, user, PostgreSQL version and postmaster start time. This confirms they are the same production database, not two separate targets.
- Runtime configuration checked without exposing values: `SITE_URL=https://maacash.bloomcoretech.com`, `RESEND_API_KEY` present, sender `MaaCash Security <security@notifications.bloomcoretech.com>`, email delivery enabled, `TURNSTILE_ENABLED=true` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` present.

## 3. Pre-migration backup

Before applying the migration:

```text
pg_dump --format=custom --compress=9 --no-owner --no-privileges
  -> neondb-pre-recovery-20261129T082404Z.dump
```

- Archive size: 962,364 bytes.
- SHA-256: `33F5E61EA52DA48E13A1FF21BD2D526313E2AF77B29004BE43A1469DF825F6DD`.
- `pg_restore --list`: 1,249 entries, including `PlatformSuperAdmin` and `_prisma_migrations`.
- Restore verification into a disposable local PostgreSQL 18.4 database succeeded for the `public` schema: 156 tables, 1 platform administrator, 78 migration rows and 2 tenants. That matches the production pre-migration state.

**Limitation:** the archive also contains Neon-managed `neon_auth` objects and Neon-specific `pg_attver` column storage options. A vanilla PostgreSQL restore required filtering those Neon-only DDL statements. A Neon-native restore into a Neon branch was not exercised because no Neon API credential was available. The application `public` schema backup was proven restorable; the Neon-managed auth schema remains Neon's responsibility.

## 4. Migration deployment

Preflight `npx prisma migrate status --config prisma.pg.config.ts` reported 79 migrations in the repository and exactly one pending: `20270112_platform_password_recovery`.

Applied with the established command:

```text
npx prisma migrate deploy --config prisma.pg.config.ts
```

Result:

- `20270112_platform_password_recovery` applied successfully.
- `_prisma_migrations.finished_at = 2026-11-29T08:29:55.846Z`; `applied_steps_count = 1`.
- `prisma migrate status` now reports **79 migrations found / Database schema is up to date**.
- `prisma migrate diff --from-config-datasource --to-schema prisma/schema-pg.prisma --exit-code` reports **No difference detected** (exit 0).
- Token table columns verified: `id`, `platformAdminId`, `tokenHash`, `expiresAt`, `usedAt`, `createdAt`; `id`, `platformAdminId`, `tokenHash`, `expiresAt` and `createdAt` are NOT NULL where declared.
- Indexes verified: primary key on `id`, unique index on `tokenHash`, index on `platformAdminId`, index on `expiresAt`.
- Foreign key verified: `platformAdminId -> PlatformSuperAdmin(id)` with `ON DELETE CASCADE ON UPDATE CASCADE`.
- Immediately after migration the new table contained 0 rows.

The migration is additive only. It creates one table and its indexes/foreign key; it does not alter, drop or rewrite any existing table, column, password hash, MFA secret, recovery code or session row.

## 5. Live recovery request and email delivery

The owner submitted the public recovery form from Chrome for the registered platform administrator address. The page returned the generic confirmation:

> If an eligible platform administrator account matches that email address, password recovery instructions will be sent. The link expires after 15 minutes and works once.

Database and provider evidence:

| Item | Value |
| --- | --- |
| Request audit | `platform.password_recovery_requested` at `2026-11-29T08:35:10.870Z`, details `{"delivered":true,"expiresInMinutes":15}` |
| Token row | created `2026-11-29T08:35:10.469Z`, expires `2026-11-29T08:50:10.217Z`, `usedAt = null` at `08:43Z` |
| Stored token material | SHA-256 hash only; the raw token exists only in the email |
| Resend message | `01a22671-a11b-789c-9251-f618567139f0`; subject “Reset your MaaCash Platform Super Admin password”; created `08:35:10.885Z`; `last_event = delivered`; recipient domain `gmail.com` |
| Rate-limit state | Request passed the IP policy and the identifier policy; no blocked response was returned |

Provider `delivered` confirms Resend accepted and handed off the message; it does not prove inbox rendering. The owner still needs to open the message. The message contains no temporary password, internal identifier or secret beyond the short-lived recovery link.

## 6. Owner reset — pending

As of `2026-11-29T08:43Z`:

- Recovery token: 1 row, 0 used, expiry `08:50:10.217Z`.
- `PlatformSuperAdmin.passwordHash`: unchanged SHA-256 fingerprint `2618877b51d3d8546d95b0ac0444d211385900bcdbc47822b2d730d5e66d2a32`; length 60 (bcrypt).
- `tokenVersion`: 2.
- `updatedAt`: `2026-11-18T12:04:52.203Z`.
- `mfaEnabled`: true.
- No `platform.password_recovery_completed` audit row exists yet.

Expected after the owner submits a valid new password (from the implemented transaction and dedicated tests):

- The token is consumed atomically and all other outstanding tokens for that administrator are invalidated.
- Only `passwordHash`, `forcePasswordReset`, `passwordPolicyVersion` and `tokenVersion` change; `tokenVersion` increments to 3.
- Every platform session row for that administrator is revoked after commit.
- A `platform.password_recovery_completed` audit row and a password-changed notification email are produced.
- No platform session is issued; the owner returns to `/platform/login` and still completes the normal MFA challenge.

These live observations must be recorded only after the owner acts. They are not claimed here.

## 7. MFA and session preservation

- The live administrator row has `mfaEnabled = true` and its TOTP/recovery-code fields were not touched by the additive migration or by the recovery request.
- The reset transaction deliberately omits every MFA column. It never disables MFA, clears the TOTP secret, regenerates recovery codes, changes the enforcement policy, changes administrator status or changes permissions.
- No trusted-device mark or platform session is created by recovery.
- Automated evidence: the dedicated suite asserts that MFA columns are byte-for-byte unchanged, the old password hash no longer verifies, `tokenVersion` increments, platform sessions are removed, another administrator's session survives, and `platformLogin` still returns `mfa: "verify"` with an MFA token.
- Live session revocation will be confirmed after the owner reset by comparing the platform session rows before and after. One active platform session existed before the reset.

## 8. Deployment record investigation

GitHub deployment `8137612238` is for `main - maacash` at `48a64770218a99172b8e4d06ff43fafed730befc`, created `2026-11-29T00:08:52Z`. Its only statuses are:

- `in_progress` at `00:08:52Z`, environment URL `https://maacash-9125.onrender.com`;
- `failure` at `00:26:43Z`, same environment URL.

It is **not** a record for the canonical service:

- The canonical `maacash` service is `srv-dbnaciff3r2c7382tjgg` and serves `maacash.bloomcoretech.com`.
- The record's service was `srv-dbp4j98m7kps739qgie0`; the Render API returns **404** for that service, it is absent from the account's service list, and `maacash-9125.onrender.com` times out.
- The canonical service's own deploy for the same commit is `dep-dc5mq4t9el5s73crm1n0`, created `00:08:51Z` and finished successfully at `00:12:28Z`. It was later deactivated normally when the current `32f2184` deploy went live at `00:48:35Z`.
- The same stale pattern repeats for `32f2184`: GitHub posts a failure against `maacash-9125.onrender.com`, while the canonical service deploys that commit successfully.

Conclusion: `8137612238` is an obsolete GitHub deployment environment bound to a retired Render service. It is not evidence that the canonical production deployment failed. The canonical deploy history, verified custom domain, live routes and `/api/health/ready` response are authoritative. No Render setting was changed to alter this record.

## 9. Live route and header verification after migration

| Check | Result |
| --- | --- |
| `GET /platform/forgot-password` | 200; `Cache-Control: no-store, max-age=0`; `X-Robots-Tag: noindex, nofollow, noarchive`; `Referrer-Policy: no-referrer` |
| `GET /platform/reset-password` | 200; same no-store, noindex and no-referrer headers |
| `GET /platform/login` | 200; contains `/platform/forgot-password` |
| `GET /api/health` | 200; `{"status":"ok"}` |
| `GET /api/health/ready` | 200; `{"status":"ready"}` after the migration, proving the live instance can reach the migrated database |
| `maacash.bloomcoretech.com` custom domain | verified on the canonical service |

## 10. Test and CI evidence

Local evidence recorded for this release:

- `tests/platform-password-recovery.test.ts`: 21 tests passed.
- Full SQLite suite: 190 files / 2,191 tests passed.
- PostgreSQL suite: 15 files / 61 tests passed after applying the full migration chain.
- `npm run typecheck`: passed.
- ESLint on changed files: passed.
- `npm run build`: passed; both recovery pages were emitted as dynamic routes.
- Mobile Playwright: 21 existing tests passed; `e2e/platform-password-recovery.spec.ts` 3 tests passed (entry point, generic unknown-address response, missing-token state).
- CI run `46204233159` on PR #72: all 6 required checks passed — SQLite generate/lint/typecheck/tests/build; PostgreSQL migration rehearsal/integration; mobile browser/offline shell; secret scan; CodeQL; dependency review/audit.
- PR #72 and PR #73 were merged through the normal protected process with merge commits; no protection bypass and no forced push.

The production migration was additionally verified after apply with `migrate status`, `migrate diff`, direct catalog queries for columns/indexes/foreign key, and the live readiness probe.

## 11. Remaining limitations

1. **Owner reset pending.** The recovery link was delivered, but the owner had not consumed it by `08:43Z`. The token expires at `08:50:10Z`; if it expires, request a fresh link and use only the newest email.
2. **Live session revocation and MFA sign-in pending.** These require the owner's new password and MFA/TOTP (or recovery code). Automated tests cover the behaviour, but live observation is not claimed.
3. **Neon-native restore not exercised.** The application `public` schema backup was restored successfully into disposable PostgreSQL after removing Neon-only storage options. A restore into a Neon branch/PITR was not performed because no Neon API credential was available.
4. **Resend `delivered` is a provider handoff event**, not proof of inbox rendering. The owner must confirm receipt and open the link.
5. **Legacy GitHub deployment environment remains noisy.** The retired `maacash-9125` service still receives GitHub deployment statuses and reports failures. Removing or reconnecting that stale integration is a separate, owner-approved cleanup; no Render change was made in this closure.

## 12. What the owner must do now (exact steps)

1. Open `https://maacash.bloomcoretech.com/platform/login`.
2. Select **Forgot password?**.
3. Enter the email address registered on the Platform Super Admin account and submit once.
4. Open the email titled **“Reset your MaaCash Platform Super Admin password”** (check spam if needed).
5. Follow the link before it expires; use only the newest email if more than one arrives.
6. Set a new password of at least 12 characters with uppercase, lowercase, a number and a symbol, then confirm it.
7. Select **Return to Platform Sign In**; the reset page never signs you in automatically.
8. Sign in with the new password.
9. Complete the normal MFA/TOTP challenge (or use a recovery code). MFA was not disabled or reset.

If the link has expired, submit the form again after the 15-minute request window and use the newest message. Do not reuse an older link.

## 13. Secret handling

- The Render API key supplied by the owner for this closure was used only for service metadata, environment retrieval and the authorised database migration. It was not written to the repository, this report or application logs.
- No database URL, email address, raw recovery token, password, MFA secret or provider key appears in this report or in the committed diff.
- The supplied Render API key should now be revoked in Render account settings; it is no longer needed.

## 14. Final classification

| Gate | Classification |
| --- | --- |
| Production database migration | **DEPLOYED AND LIVE-VERIFIED** |
| Recovery email delivery | **DEPLOYED AND LIVE-VERIFIED** |
| Owner password reset | **PENDING — OWNER ACTION** |
| Session revocation / MFA sign-in | **PENDING — OWNER ACTION** |
| Deployment record conflict | **RESOLVED — OBSOLETE NON-CANONICAL RECORD** |
| Overall closure | **AMBER — one owner action remains** |

The engineering and production-database blockers are removed. The owner can recover access now. The release becomes GREEN only after the owner completes the reset and signs in through the normal MFA challenge.