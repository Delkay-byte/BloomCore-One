# Cloudflare Turnstile Setup

## 1. What is implemented

- Client widget: `src/components/security/TurnstileWidget.tsx`
  (explicit render, loading/success/error/expiry states, reset after a failed
  submission, hidden `cf-turnstile-response` field, accessible status text).
- Server verification: `src/lib/security/turnstile.ts`.
- Protected actions:

| Page | Turnstile action |
|---|---|
| `/login` (shared portal) | `login` |
| `/admin/login` | `admin_login` |
| `/platform/login` | `platform_login` |
| `/forgot-password` | `password_reset` |

- Customer login uses the shared `/login` page, so it is covered by the same
  `login` action.

## 2. Server verification rules

When `TURNSTILE_ENABLED=true`, every protected submission must:

1. Present a token (`cf-turnstile-response`).
2. Pass Cloudflare Siteverify at
   `https://challenges.cloudflare.com/turnstile/v0/siteverify`.
3. Report `success === true`.
4. Report a hostname present in `TURNSTILE_ALLOWED_HOSTNAMES`.
5. Report the exact action expected by the form.
6. Report a `challenge_ts` no older than 10 minutes and not from the future.
7. Not have been used before (`TurnstileTokenUse` unique ledger).

Missing token, missing keys, network failure, timeout or unexpected response all
reject the request. The browser widget rendering is irrelevant to the decision.

Siteverify answers definitive rejections with **HTTP 400** and the normal JSON
envelope (`invalid-input-secret`, `timeout-or-duplicate`,
`invalid-input-response`), so the verifier parses the body before the status:
only a malformed body, a 5xx or a transport failure counts as `unavailable` and
is retried once. A real verdict is never retried.

The widget only reports `ready` when Cloudflare issued a token. Every login form
keeps **Sign In** disabled until then and refuses a submission that carries no
token, so an unsolved challenge can no longer reach the server as a generic
"security verification failed".

## 3. Environment variables

| Variable | Where | Value |
|---|---|---|
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Render build env | Site key from Cloudflare |
| `TURNSTILE_SECRET_KEY` | Render runtime env | Secret key from Cloudflare |
| `TURNSTILE_ENABLED` | Render runtime env | `false` until rollout step 4 |
| `TURNSTILE_ALLOWED_HOSTNAMES` | Render runtime env | `maacash.bloomcoretech.com,maacash.onrender.com,bloomcore-one.onrender.com` during the domain transition |

The site key is public by design. The secret key must never be placed in a
`NEXT_PUBLIC_*` variable, committed, pasted into chat, or logged.

## 4. Cloudflare dashboard steps (owner)

1. Sign in to <https://dash.cloudflare.com/>.
2. Go to **Turnstile → Add widget**.
3. Widget name: `MaaCash`.
4. Hostnames: add `maacash.bloomcoretech.com`, and keep
   `maacash.onrender.com` and `bloomcore-one.onrender.com` until the owner
   confirms the old origins can retire.
5. Widget mode: **Managed**.
6. Copy the **Site Key** and **Secret Key**.
7. In Render → `bloomcore-one` → Environment, add:
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY` = site key
   - `TURNSTILE_SECRET_KEY` = secret key
   - `TURNSTILE_ALLOWED_HOSTNAMES` = `maacash.bloomcoretech.com,maacash.onrender.com,bloomcore-one.onrender.com`
   - keep `TURNSTILE_ENABLED=false` for this deploy.
8. Save and let Render redeploy (the public site key is embedded at build time).
9. Verify a normal login still works with Turnstile disabled.
10. Change `TURNSTILE_ENABLED=true`, redeploy, then verify:
    - login with a completed challenge succeeds;
    - submitting the form without a token fails;
    - a token issued for `admin_login` cannot be used on `/login`.
11. If login breaks, immediately set `TURNSTILE_ENABLED=false` and redeploy.

## 5. Test keys for local development

Cloudflare publishes always-pass and always-fail test keys at
<https://developers.cloudflare.com/turnstile/troubleshooting/testing/>.
Use them in `.env.local`; they are not for production. Automated tests mock the
Siteverify HTTP call instead of using real credentials.

## 6. Rollout safety

Order matters: **keys first, flag second**. Deploying with
`TURNSTILE_ENABLED=true` and no keys rejects every login by design. The flag is
declared as `false` in `render.yaml` so a missing dashboard value cannot enable
verification by accident.

## 7. Diagnosing "the security check keeps failing"

The protected server log is the only source of truth. Every rejection writes one
`security_event` line to the Render log stream, for example:

```
{"kind":"security_event","event":"turnstile.verification_failed","route":"admin_login","reason":"replay","detail":"token-already-consumed"}
```

| `reason` | Meaning | Fix |
|---|---|---|
| `missing` | The form was submitted before Cloudflare issued a token (the widget was still solving or had errored). | Not a Cloudflare problem. The forms now keep **Sign In** disabled until a token exists; reload the page if a cached bundle is still served. |
| `replay` | The same token was submitted twice, or reused after a successful login from the back/forward cache. | Not a Cloudflare problem. The forms are single-flight; solve the **new** challenge shown after the failure. |
| `configuration` | Siteverify rejected the secret (`invalid-input-secret` / `missing-input-secret`). | The secret in Render does not belong to the deployed site key. Copy both from the same Cloudflare widget and redeploy. |
| `hostname` | The token was solved on a hostname outside `TURNSTILE_ALLOWED_HOSTNAMES`. | Add the public hostname. Scheme, port, path and trailing slash are normalised away. |
| `action` | The token was rendered for a different form. | Pass the same action string to the widget and the verifier. |
| `expired` | `challenge_ts` older than 10 minutes. | Solve the challenge again. |
| `rejected` | Cloudflare said `success:false` (`invalid-input-response`) or the timestamp is in the future. | Usually a stale or foreign token; reload and solve again. |
| `unavailable` | Siteverify or the single-use ledger could not be reached. | Transient and retried once; check Render egress and database health if it persists. The ledger failure is logged as `turnstile.ledger_unavailable`. |

Check a secret without changing code (never commit the value):

```powershell
$secret = $env:TURNSTILE_SECRET_KEY
Invoke-RestMethod -Method Post \
  -Uri https://challenges.cloudflare.com/turnstile/v0/siteverify \
  -Body @{ secret = $secret; response = "XXXX.DUMMY.TOKEN.XXXX" }
```

`error-codes: invalid-input-response` means the secret itself is valid and only
the dummy token was rejected. `invalid-input-secret` means the secret is wrong,
deleted or from another widget — the challenge then looks healthy in the browser
while every login is rejected.

Browser-side codes (`300010`, `600010`, …) are reported by Cloudflare to the
page. `300*`, `600*`, `110600`, `110620` and `200500` are retryable; the widget
retries them with backoff and then offers **Retry security check**. `110200` and
`400021` are configuration errors: the site key is not authorised for the current
hostname. Automated browsers are routinely flagged as bots (`300010`), so a real
browser on the production origin is the acceptance test.

The wrapper exposes `data-turnstile-state="loading" | "ready" | "error"` for
support and end-to-end tests; `ready` means a token was issued, not merely that
an iframe rendered.

## 8. Actions reference

Cloudflare returns the action recorded at widget render time. If a new form is
added, pass the same action string to `<TurnstileWidget action="...">` and to
`verifyTurnstile({ action: "..." })`; otherwise verification fails with
`reason: "action"`.
