# MaaCash 3.0 — isolated QA environment setup and authorisation

Status: **owner action required.** No isolated QA application was available to
the Phase 2 verification run. This document is the exact provisioning request;
it contains no credentials and must not be used to request any secret in an
agent conversation.

## 1. What was inspected

- Repository: `Delkay-byte/BloomCore-One`, Phase 2 head at verification time
  `c33c0805974cda22898df4161625ecd5e7548e70`.
- Local `.env` database target: a repo-local SQLite file (`demo-verify.db`). It
  is not an application or QA environment.
- No `QA_DATABASE_URL`, `QA_APP_URL` or equivalent deployment binding is
  configured in the repository or the agent environment.
- `render.staging.yaml` deploys `main`, not the Phase 2 branch. It is a shared
  staging service, not an authorised disposable QA target.
- The QA generator exists and its unit tests pass, but no persistent synthetic
  business has been created or exercised in a real application.

**Conclusion:** operational acceptance is BLOCKED until an isolated QA
application and its database are authorised by the owner.

## 2. Required isolated environment

| Item | Requirement |
| --- | --- |
| Application | A dedicated MaaCash deployment running the exact Phase 2 commit, separate from production, staging and the real Madave tenant. |
| Database | A dedicated PostgreSQL database owned by the QA deployment. It must be disposable: schema resets and fixture rebuilds destroy no real customer data. |
| Identity | No real customer, worker, phone number, Ghana Card, MoMo account or bank detail may exist in it. |
| Provider access | Payment, WhatsApp, SMS, email delivery and AI provider integrations disabled or pointed at owner-managed synthetic test accounts. No real transaction. |
| Retention role | `maacash_audit_maintenance` must exist for audit retention, but the normal application role must not be a member. |
| Build commit | Recorded in the QA run evidence and verified by the deployment dashboard. |
| Reset authority | Owner explicitly confirms in writing that this exact target is disposable before any `--reset --apply`. |

## 3. Required application environment

Set these in the hosting platform's secret manager, never in source, reports or
an agent prompt:

- `DATABASE_URL` and `DIRECT_URL` for the isolated QA database only.
- `JWT_SECRET`, `MFA_ENCRYPTION_KEY`, `RATE_LIMIT_HMAC_SECRET`.
- `SITE_URL`, `NEXT_PUBLIC_SITE_URL`, `NEXTAUTH_URL` pointing at the QA origin.
- `TURNSTILE_ENABLED=false` for synthetic operator accounts unless owner-managed
  QA keys are supplied.
- `PAYSTACK_ENABLED=false` and all messaging/AI delivery disabled unless an
  owner-managed synthetic test configuration is explicitly authorised.
- `EMAIL_DELIVERY` disabled or confined to an owner-managed sink.

No previously exposed credential may be reused. The owner supplies secrets
through the platform; the agent never receives their values.

## 4. Database roles and grants

- Application role: owns application tables, can insert/update business data,
  cannot update, delete or truncate audit rows, and is not a member of
  `maacash_audit_maintenance`.
- Migration role: table owner or equivalent, used only by the isolated
  deployment pipeline for `prisma migrate deploy`.
- Retention role: `maacash_audit_maintenance`, granted only to the maintenance
  job that calls `maacash_purge_audit_logs`.
- QA reset role: a separate login authorised by the owner for the generator's
  audit-retention window. It must not be the production application role.

## 5. Tenant and accounts

| Record | Required identity |
| --- | --- |
| Tenant id | `qa-demo-tenant` |
| Tenant code | `QA-DEMO` |
| Tenant name | `MaaCash Demonstration Co. (synthetic)` |
| Seed batch | `QA-DEMO:<profile>:qa-demo-tenant` |
| Profiles | `standard` for acceptance; `small` for quick demos. Keep profiles distinguishable. |
| Owner administrator | Invited by the owner through the application, then authenticated by the owner. Never supply a password to the agent. |
| Independent approver | Separate active administrator in the same tenant, not the maker. |
| Supervisor | Active branch-scoped supervisor account. |
| Collector | Active collector assigned to a synthetic customer cohort. |
| Other worker | Active branch worker for branch/receipt steps. |

Staff accounts are created with unusable random hashes and
`forcePasswordReset = true` unless the owner supplies
`QA_DEMO_ADMIN_PASSWORD_HASH` as a bcrypt hash through the platform secret
store. The generator never reads or prints a plaintext password.

## 6. Generator confirmation values

- `NODE_ENV` must not be `production`.
- `QA_DEMO_CONFIRM=CREATE_SYNTHETIC_DEMO_TENANT` is required for apply/reset.
- Dry run is the default: `npm run demo:qa`.
- Create: `npm run demo:qa:apply`.
- Small profile: `npx tsx scripts/demo/generate-qa-data.ts --apply --profile=small`.
- Reset is destructive and requires the owner's explicit disposable-target
  confirmation first: `npm run demo:qa:reset`.

The generator refuses hosted provider hosts and re-checks tenant identity after
connecting. Do not modify those guards.

## 7. Safe reset procedure

1. Owner confirms the target application URL, database host/name and deployment
   commit in writing.
2. Verify the tenant id/code/name match section 5.
3. Verify no real customer rows exist outside the synthetic tenant.
4. Run `npm run demo:qa` dry run and read the planned counts.
5. Only then run `npm run demo:qa:reset`, once, for the authorised target.
6. Re-run apply if a clean rebuild is required.
7. Record the seed batch, build commit and operator roles in the QA evidence
   pack. Do not repeatedly destroy and recreate the dataset.

Recovery: if the generator aborts, leave the tenant untouched, preserve the
audit-retention window, and restore from the isolated database snapshot. Never
repair by assigning money rows to an arbitrary tenant or deleting conflicting
records.

## 8. Evidence required for acceptance

For each of the ten operations, record: QA tenant id, seed batch, build commit,
operator role, operation reference, expected result, actual result, audit row id,
policy version ids and pass/fail. Screenshots and recordings must be reviewed
for credentials, tokens and real personal data before external use.

## 9. Actual environment established on 30 November 2026

- Application: loopback `http://localhost:3102`, production build of Phase 2
  commit `0a217fddac7b7974975fffbedfc0207aaf25f8e4`.
- Database: new dedicated PostgreSQL database `maacash_qa` on the authorised
  loopback cluster `127.0.0.1:55499`; UTF8; 85 migrations applied; no drift.
- Tenant: `qa-demo-tenant`, code `QA-DEMO`, name
  `MaaCash Demonstration Co. (synthetic)`.
- Runtime role: `maacash_qa_app` (NOSUPERUSER, DML only, no retention role).
- Retention role: `maacash_audit_maintenance`; reset role `maacash_qa_reset` is
  its member and was not used for ordinary verification.
- Migration rehearsal used the table-owner role. FD-6 remains unchanged.
- External HTTPS deployment: blocked. The available `RENDER_API_KEY` returned
  HTTP 401 and no authorised workspace/service ownership was established. A
  self-signed loopback HTTPS proxy was built but the browser refused its
  untrusted certificate; no certificate check was bypassed.

Full evidence: `docs/testing/QA-PROVISIONING-AND-VERIFICATION-REPORT.md`.
