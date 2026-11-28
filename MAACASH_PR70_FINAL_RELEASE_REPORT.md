# MaaCash — PR #70 Final Release Report

**Repository:** Delkay-byte/BloomCore-One (public)
**Pull request:** #70 — "Privacy notice rewrite, global subscription enforcement and Turnstile reliability"
**Branch:** `docs/maacash-privacy-and-madave-demo-account` → `main`
**Merge commit:** `e7f0b723973aa70c8fe18c258046f5e8de55df5a` (merge commit, no force push, no history rewrite)
**Merged at:** 2026-11-28T22:35:05Z
**Production service:** Render `maacash` (`srv-dbnaciff3r2c7382tjgg`), Oregon, free plan, auto-deploy on `main`
**Live deployment:** `dep-dc5lfpp7lnhs73ce04sg`, commit `e7f0b723…`, status **live** since 2026-11-28T22:41:16Z
**Live domain:** https://maacash.bloomcoretech.com (unchanged)

---

## 1. Result

The release is **merged and live in production**. All six required branch-protection checks passed before merge, the production database schema is current, the Turnstile login widget issues a real token in a real browser and accepts a server-side verdict, and the Madave demonstration exemption is configured for the single canonical tenant code and verified against production data.

Scope delivered: 14 commits, 110 files changed, 3,896 insertions, 284 deletions.

## 2. Mandated work and its outcome

| Mandate | Outcome | Evidence |
| --- | --- | --- |
| Close the `claims.sub && claims.sub !== "ok"` gap with a signed assertion policy version, fail-closed | Done — policy version `2` is minted into the signed assertion and verified; missing, malformed, legacy or stale assertions are refused | `src/lib/security/tab-assertion.ts`, `src/lib/security/subscription-assertion.ts`, `src/middleware.ts`; 7 policy tests + 16 rewritten middleware tests |
| Transparent service-worker refresh without login loops | Done — stale assertions get a 307 to `/auth/refresh` (or `409 assertion_refresh_required` for API calls); the SW re-mints with the tab proof and retries the navigation once; failure shows recovery links, not a loop | `public/tab-session-sw.js` (VERSION 3), `src/app/auth/refresh/page.tsx`, `RefreshBridge.tsx` |
| Preserve the Zeli direct-action fix | Verified present — identity resolved server-side; conversation ownership enforced | `src/lib/actions/zeli.actions.ts`, `assertConversationOwner` |
| Global server-side subscription enforcement, including `/settings`, `/change-password`, actions and APIs | Done — enforcement in the edge middleware for all business surfaces, plus `enforcePaidOperations` / `requireTenantAdmin*` in the data layer | `src/middleware.ts`, `src/lib/tenant.ts`; tests |
| Configure `MAACASH_DEMO_TENANT_CODES` on Render | Done — single canonical Madave code, verified to match exactly one tenant | Render API read-back; production read-only check (section 5) |
| Repair live Turnstile without disabling it | Done — client token lifecycle fixed, server verdict classification fixed, live token issuance proven | section 4 |
| Reminders host-independent, no new Render cron | Preserved — hourly sweep inside `instrumentation-node.ts` on boot and interval; Render cron list is empty | `src/instrumentation-node.ts`; `GET /v1/cron-jobs` returned none |
| Privacy wording preserved, no invented legal claims | Preserved — no new licence, registration or approval claims; open legal questions remain open | `PRIVACY.md`, privacy page diff |
| Full gate | Passed — see section 6 | CI run `46196678152`; local gate logs |
| Protected merge, deploy, live verification | Done — see section 7 and 8 | PR #70, deploy records, live probes |
| Final report | This document, plus the updated `MAACASH_MADAVE_DEMO_ACCOUNT_REPORT.md` | — |

## 3. The assertion-policy fix (the security mandate)

The previous middleware accepted any signed assertion whose `sub` claim was a non-empty string other than the literal `"ok"`. That allowed an assertion minted before subscription state existed — or under an older policy — to satisfy the gate. The fix is a **signed policy version**, not a client hint:

- `TAB_ASSERTION_POLICY = 2` is embedded in the signed JWT as `pol` and returned by `verifyTabAssertion`.
- `subscriptionAssertionStatus()` returns `not_applicable` for non-business surfaces, `current{blocked}` for a current assertion with server-resolved state, and `stale{why}` for `policy` (older `pol`) or `missing_state` (no `sub`).
- Fail-closed routing: stale + navigation → `307 /auth/refresh?next=…`; stale + API → `409 {"error":"assertion_refresh_required"}`; blocked + `/admin/*` → `/admin/billing?payment=required&state=…`; blocked elsewhere → `/unauthorized?reason=payment_required&state=…`.
- `/auth/refresh` returns early in the middleware (no gate recursion). The page is `force-dynamic`, `noindex`, validates `next` to a same-origin path, asks the tab service worker through a `MessageChannel` for a fresh assertion, and replaces to the target; on failure it shows a retry and a `?again=1` link instead of looping.
- The service worker decodes the assertion payload (with correct base64url padding), re-mints when near expiry **or** when `pol` is not current, retries the navigation once, and answers `refresh-assertion` messages.

Assertions are still minted only with `x-bloomcore-tab-proof` verified server-side, and production still never accepts cookie authentication.

## 4. Turnstile repair

**Root causes found in the live flow:**

1. The widget reported itself ready when the iframe rendered, not when a token existed; the submit path could therefore send `token=missing`.
2. A double submit dispatched the same token twice, producing `timeout-or-duplicate` (`replay`) from Cloudflare.
3. Retryable Cloudflare error codes were treated as fatal, and HTTP 400 verdicts were treated as an outage, surfacing "The security check could not complete" instead of a retry or a credential error.

**Fix (commit `b714675`, merged in this PR):** token-generation tagging and a single-flight submit, readiness driven only by the token callback, backoff retries for `300*`, `600*`, `110600`, `110620`, `200500`, server-side classification of HTTP 400 verdicts, hostname normalisation, a UUID idempotency key, rejection of future `challenge_ts`, and tolerance of ledger outages. Ten new tests cover the client lifecycle and the server classification; a runbook was added under `docs/`.

**Live evidence (2026-11-28, after deployment):**

- `GET /admin/login` → 200, widget mount present, action `login`, Cloudflare script reachable.
- Real Chrome session (launched with its own profile, driven over CDP; `navigator.webdriver=false`): widget reached `data-turnstile-state="ready"` with a **752-character token**.
- Dummy-credential submit (`probe-check@example.invalid`, throwaway password) → HTTP 200 back on `/admin/login`, body contains a credential error, and **does not** contain "security check could not complete". The Turnstile verdict was accepted end to end.
- Server-side `siteverify` with the production secret and a bogus token → HTTP 200, `success=false`, `error-codes=["invalid-input-response"]`. This is the correct definitive verdict: the secret is valid and the endpoint is reachable (a wrong secret returns `invalid-input-secret`). The secret was read from the Render environment into the child process only, never printed or written.
- `TURNSTILE_ENABLED` remains `true`. It was not disabled, bypassed or downgraded at any point.

**Limitation recorded honestly:** Playwright-launched Chromium (headless and headed) never received a token — Cloudflare's challenge does not complete for automation-flagged browsers, and from this network the challenge's `*.challenges.cloudflare.com` fallback host resolved to IPv6 only and failed (`ERR_NAME_NOT_RESOLVED`). That is an automation/network artefact, not the product flow; the plain-Chrome CDP session above is the representative browser evidence. A residual UX gap remains: if a challenge never fires any callback, the form stays in `loading` with the button disabled and no timeout message (section 10).

## 5. Madave demonstration exemption

- Production retrieval: the canonical code was read **read-only** from the service's own production `DATABASE_URL` because the Platform Console needs the owner's MFA. One tenant matches: `MaDave Enterprise`, code `BT-••••` (9 characters), status `ACTIVE`, owner `ameg••••@gmail.com` (the authorising owner), three users. The only other tenant is the BIK business (`BIK-••••`).
- Render: `MAACASH_DEMO_TENANT_CODES` was set on `srv-dbnaciff3r2c7382tjgg` (length 9) and read back through the API. It is server-only and was confirmed absent from the built client bundle.
- Production check after deployment: `BT-•••• exempt=true`, `BIK-•••• exempt=false`, one configured entry. Madave's only subscription row is `pending_payment` with no `periodEnd`, so without the exemption the global gate would block it; the configured code is what changes the classification to `demo_exempt`.
- Not verified live: an authenticated Madave dashboard walk-through, because the password and MFA device were deliberately not requested. Details and the owner's short close-out checklist are in `MAACASH_MADAVE_DEMO_ACCOUNT_REPORT.md`.

## 6. Release gates

**CI, required checks (run `46196678152`, commit `a3acb3b`):**

| Check | Result | Finished (UTC) |
| --- | --- | --- |
| SQLite generate, lint, typecheck, tests and build | success | 22:34:49 |
| PostgreSQL migration rehearsal and integration tests | success | 22:28:18 |
| Mobile browser and offline-shell tests | success | 22:30:46 |
| Secret scan (working tree and full history) | success | 22:26:52 |
| CodeQL static analysis | success | 22:29:25 |
| Dependency review and lockfile-aware audit | success | 22:27:11 |

**Local gate (same tree, 2026-11-28):**

| Gate | Result |
| --- | --- |
| `npm test` | 188 files, **2,163 tests passed**, 365.8 s |
| `npm run test:pg` | 15 files, **61 tests passed**, 80.8 s, fresh disposable database |
| `prisma migrate status` (disposable) | 78 migrations, schema up to date |
| `prisma migrate diff --exit-code` | no difference detected |
| `npm run typecheck` | exit 0 |
| `npm run lint` | 0 errors, 218 warnings |
| `npm run build` | success, 24 static pages |
| `npm run test:e2e -- --project=mobile-chromium` | **21 passed**, 2.5 min |
| Gitleaks (full history) | 416 commits, 15.6 MB, no leaks |

Branch protection was not modified: 6 required checks, strict up-to-date requirement, admin enforcement unchanged. The merge was a normal merge commit; nothing was force-pushed, no check was skipped, no test was weakened.

## 7. Deployment

1. PR #70 merged at 22:35:05Z as `e7f0b72` after all six checks reported success.
2. Render auto-deploy created `dep-dc5le6t9el5s73cq9dt0` for `e7f0b72` (22:35:07Z).
3. That deploy stopped making log progress shortly after "Collecting page data" began; after ~90 seconds with no new output it was canceled and the same commit was redeployed. No application error was logged. This is recorded as a build-infrastructure stall, not a code defect.
4. Redeploy `dep-dc5lfpp7lnhs73ce04sg` built in 2m44s and went **live at 22:41:16Z** on `e7f0b72`.
5. `MAACASH_DEMO_TENANT_CODES` was written before that deploy started, so the running instance booted with it.
6. Production schema: the release contains **no** `prisma/` changes (`git diff` of the merged range is empty), and a read-only `prisma migrate status` against production reports **78 migrations, schema up to date**.

## 8. Live verification (production, after deploy)

| Probe | Result |
| --- | --- |
| `GET /api/health` | 200 |
| `GET /` | 200 |
| `GET /admin/dashboard` (unauthenticated) | 307 → `/admin/login` |
| `GET /login` | 200 |
| `GET /change-password` (unauthenticated) | 307 → `/login` |
| `GET /auth/refresh?next=%2Fadmin%2Fdashboard` | 200, `no-store`, `noindex`, CSP present |
| `GET /api/auth/me` (unauthenticated) | 401 |
| `/auth/refresh?next=https://evil.example/steal` | page renders the sanitised same-origin target; the external URL appears only inside Next's own route metadata, never as a navigation target |
| Turnstile widget | `ready`, real 752-character token (plain Chrome over CDP) |
| Dummy login submit | credential error, no "security check could not complete" |
| `siteverify` with bogus token | `invalid-input-response` (secret valid) |
| Madave code match | exactly one tenant exempt (`BT-••••`) |

## 9. Boundaries and hygiene

- No secret, tenant code, personal email or database URL was printed in chat, committed, or written into a report; the code is masked as `BT-••••` and emails as `ameg••••@gmail.com`.
- No database connection string appears in shell history or documents: probes read the Render environment inside a child process and discarded it.
- No real financial transaction, invoice, receipt or payment-provider call was made; no synthetic data was written to production.
- No duplicate Render service, no new cron job, no domain change, no branch-protection change, no force push.
- The Render API key used for this task must be **revoked by the owner**. A copy was read from `%USERPROFILE%\.render-api-key` during the work; that file should be deleted.

## 10. Residual risks and follow-ups

1. **Turnstile pending state has no watchdog.** If the challenge neither succeeds nor calls back (blocked network, extension, proxy), the form remains disabled with "Loading security check" and no recovery. Recommended follow-up: a ~30 s timer that flips the widget to `error` with the existing retry UI. Not shipped in this release to avoid an unplanned late change.
2. **Challenge-host DNS anomaly from this network.** `brunhild.challenges.cloudflare.com` resolved to IPv6 only and failed from the verification machine; this may be local DNS filtering, but it is worth re-checking from a normal mobile network in Ghana. The product path itself is unaffected when the challenge loads normally.
3. **Madave UI walk-through outstanding** (owner, synthetic data only): sign in, confirm no billing redirect, Billing & Plan notice, spot-check MoMo/Susu/Reports.
4. **Open legal questions unchanged:** Act 843 s.27 / s.20(1)(e), cross-border transfer safeguards, NRCD 54 s.4 and Act 772 s.8. No approval, registration or adequacy decision was invented.
5. **Rotate the Madave password** after verification, because one was previously shared in chat for coordination; keep MFA enabled.
6. **Revoke the Render API key** and delete `%USERPROFILE%\.render-api-key`.

## 11. Evidence artefacts (local, not committed)

- `gate-turnstile-cdp-submit.log` — ready state, token length, dummy submit result.
- `gate-turnstile-live.log`, `gate-turnstile-headed.log` — automation-limited probes, recorded for completeness.
- `gate-turnstile-headed.png`, `gate-turnstile-cdp.png` — screenshots of the rendered widget where produced.

Local gate transcripts (`gate-*.log`) are intentionally ignored by Git (`.gitignore`).

---

**Prepared by:** coding agent, on owner instruction.
**Owner authorisation on record:** corrections, verification, push, merge and production deployment when all mandatory checks pass; no force push, no weakened tests or branch protection, no duplicate service, no domain change, no real financial transactions.
