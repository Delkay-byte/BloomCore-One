# MaaCash 3.0 — external HTTPS QA deployment requirement

Status: **blocked — owner infrastructure authorisation required.** No external
HTTPS deployment has been made or claimed. The authorised operational target
remains the isolated loopback QA application at `http://localhost:3102`.

## What was verified

| Item | Verified state |
| --- | --- |
| Local QA application | `http://localhost:3102`, production build, reachable |
| Local PostgreSQL | `maacash_qa` on loopback `127.0.0.1:55499`, UTF8, 85 migrations, no drift |
| Render API key present in the environment | Returned **HTTP 401**; no workspace or service ownership could be established |
| Billable resources created | None |
| Trusted external HTTPS | **Not achieved.** A self-signed loopback proxy was rejected by the browser and is not counted as acceptance |
| Certificates | No validation was bypassed, and no self-signed certificate is claimed as trusted |

## Why it is still blocked

An external HTTPS deployment needs an account the owner controls and has
authorised. The available API credential is rejected, and deploying into an
unverified workspace would risk placing customer data and secrets in an account
whose ownership nobody has established. That is a security decision, not a
convenience one, so the deployment was not attempted.

## What an authorised deployment requires

| Requirement | Detail |
| --- | --- |
| Workspace ownership | A hosting account the owner controls, with confirmed owner identity and access to its API token or dashboard |
| Application service | One Node/Next.js service running the existing build; the repository already contains `render.yaml` and `next.config.ts` |
| PostgreSQL resource | A managed PostgreSQL instance (14+) with network access from the application service; the repository uses `prisma.pg.config.ts` and 85 migrations |
| Environment secrets | `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `MFA_ENCRYPTION_KEY`, `RATE_LIMIT_HMAC_SECRET`, `PLATFORM_OIDC_*` if OIDC is used, plus provider keys only if that provider is in scope. Values go into the platform's secret store, never into the repository or chat |
| TLS and domain | Platform-managed TLS certificate and a hostname the owner controls; the QA hostname must be recorded so the auth callback and `SITE_URL` match exactly |
| Database-role separation | A least-privilege runtime role (no `CREATEROLE`, not the audit-retention role), a migration role, and a separate retention/reset role as described in `docs/security/DATABASE-ROLE-MODEL.md` |
| Seeding | The existing synthetic QA batch only. No production data, no generator reset of the persistent QA tenant |
| Estimated resources | 1 application instance (small), 1 PostgreSQL instance (small), platform TLS. **Estimates only — not a quoted or confirmed charge.** Actual cost depends on the owner's plan |
| Owner action | Authorise the account and service, provide the platform API token or perform the first deploy in the dashboard, and confirm the hostname for callback configuration |

## What remains true without it

Commission reversal, reconciliation adjustment, branch-transfer approval, the
daily-account correction and withdrawal reversal are all verified or verifiable
on the loopback QA application. External HTTPS affects the *channel* of that
evidence, not the correctness of the controls. It stays a separately tracked
blocker and does not, by itself, invalidate workflows proven locally.
