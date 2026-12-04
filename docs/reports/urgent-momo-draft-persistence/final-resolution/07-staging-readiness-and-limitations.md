# 07 - Staging readiness and limitations

## State of the two staging services (verified 2026-12-04, read-only Render API)

| Service | Branch | Live commit | Concern |
|---|---|---|---|
| `bloomcore-one-staging` (`srv-dbl3vb3l550s73efh03g`) | `main`, auto-deploy off | `67cb5792939d` (2026-11-07) | 306 commits behind `2a15307`; `PAYSTACK_SECRET_KEY` is not marked as a test key; no Resend/`EMAIL_FROM` |
| `maacash-staging` (`srv-dbto0188v5cc73ar4d30`) | `security/comprehensive-hardening-sec-01-to-sec-16`, auto-deploy on | `b81047023466` (2026-11-17) | unrelated security branch; `MFA_ENFORCEMENT=optional` |

Database isolation was verified: production `ep-lively-mode`, `bloomcore-one-staging` `ep-old-water`, `maacash-staging` `ep-hidden-bread` - three distinct Neon hosts, and neither staging service holds production credentials.

## Why nothing was deployed to staging

- `bloomcore-one-staging` would need a deploy of current `main` (or of this branch) that runs 306 commits of migrations against a shared database, with an unverified payment credential and no way to send mail. That is an irreversible change to shared infrastructure for a build that would not have been verified with a QA account anyway.
- `maacash-staging` runs an unrelated security branch; switching it to `main` needs a review of that branch and of its migration compatibility. Its MFA setting is `optional`, so it would not exercise the enforced-MFA path production runs.
- No verified synthetic tenant with credentials was available. `QA-DEMO` and `MaaCash Demonstration Co.` do not exist in any ref of the repository; the seeders create `STG-A`/`STG-B` and `PENTEST-A`/`PENTEST-B`. No account was created, because creating one requires proving the target database and provider credentials are isolated from production and from the genuine business.
- Day-1 disk space is 14 GB free of 475 GB; provisioning another service or a large local database was not attempted.

## What this means

Staging QA is **BLOCKED**, not skipped. The code fix, the automated tests and the browser regression are complete and run in CI on GitHub-hosted Linux runners, which is the isolated target the brief allows. They have not been exercised against a running staging deployment, so no claim is made that the deployed application behaves as the tests do.

## To unblock

1. A staging target whose deployed commit contains the fix - either a fresh isolated service on a disposable database with test-only provider keys, or `maacash-staging` migrated deliberately (MFA set to `enforce`) after its security branch is reviewed.
2. One synthetic tenant, one branch and one least-privilege MoMo agent account created in that target, plus the ability to sign in (no MFA or Turnstile bypass).
3. Confirmation that its database host and payment credentials are not production's.

Then: verify `/api/health` reports the commit under test before touching the UI, and run the draft/submission scenarios in `05-automated-test-results.md` through the real form.
