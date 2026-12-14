# MaaCash — MoMo-First Checkout Release Readiness

Date: 14 Dec 2026. Scope: Paystack Mobile Money first, card optional, for MaaCash subscription checkout. TEST mode only; no LIVE payment initiated.

## Branch / worktree state

- Worktree: `BloomCore-One-free-trial/`, branch `feat/maacash-14-day-free-trial`, HEAD `6c6c511c96896799654653fed3a9ad523ac2b8b0` (unchanged — nothing committed, pushed, merged or deployed).
- PRs rechecked this turn: #89 (`935f10d` → `main`), #90 (`4af6bab` → `feat/maacash-quick-transaction`), #91 (`6c6c511` → `feat/maacash-permanent-owner-entitlement`); all OPEN, MERGEABLE/CLEAN; ancestry `d586a19 ⊂ 935f10d ⊂ 4af6bab ⊂ 6c6c511`. Latest CI on `6c6c511`: run `49253761780`, conclusion success.
- Production currently serves `d586a19`; it was not touched.

## Files changed (uncommitted, isolated worktree)

Modified:
- `src/app/admin/(workspace)/billing/BillingClient.tsx` (+347) — MoMo handlers, polling/status integration, form + waiting render, reload restore, OTP-modal gating for attempts with a chosen network.
- `src/lib/actions/billing.actions.ts` (+6) — `payableAction.network` exposed to the client.
- `src/lib/payments/zeli-subscriptions.ts`, `src/lib/payments/charge-attempts.ts` — one customer-safe wording fix each (legacy OTP reason string: "Enter it here" → "Complete it there…"), so no server string invites entering a code in the website. Behaviour otherwise unchanged.

New (untracked):
- `src/lib/payments/ghana-momo.ts` (53 lines) — network codes/labels `mtn`/`vod`/`atl`, default `mtn`, phone normalisation/masking helpers.
- `src/components/billing/MobileMoneyForm.tsx` (153) — network radios, Ghana phone field, fixed amount display, no PIN/OTP fields.
- `src/components/billing/MobileMoneyWaiting.tsx` (101) — waiting screen: amount, network, masked phone, reference, provider text, "do not approve a second payment", Check status, conditional retry.

No PIN or OTP is collected by the website for MoMo attempts: verified in code (the only PIN/OTP strings in the new components are the explanatory "never asks for your wallet PIN…" copy) and in the live UI. Authorisation text says "complete it on your phone"; no per-network PIN-only promise is made. The legacy OTP modal remains reachable only for pre-existing attempts with no network recorded.

## Migration / schemas

- No new migration. `ZeliChargeAttempt.network` already exists in both Prisma schemas and migration `20261122_charge_attempts`.
- PostgreSQL safety proven on isolated container `maacash-momo-pg` (PostgreSQL 18.7, db `momo_migration_test`, port unpublished): applied `20261122`, `20261123`, `20261206`, `20270113` over pre-seeded rows; md5 snapshots of `ZeliSubscription` (3 rows) and `ZeliChargeAttempt` (3 rows) identical before/after; `network` nullable TEXT present; new columns null on old rows. Result: `MIGRATION_SAFETY_PASS` (log `.qa-temp/pg-migration-check.log`). No production database contacted.
- Both Prisma schemas confirmed consistent for `ZeliChargeAttempt` (identical model block; neither contains `maskedPhone`).

## Provider-verified (real Paystack TEST)

- Raw probe (`.qa-temp/momo-probe.log`): POST `/charge` HTTP 200 `status:true` → `success` for `mtn`, `atl`, `vod`; server-side `/transaction/verify/<ref>` HTTP 200 `success`, amount 100 GHS. References `MC-MOMO-MTN-MXNBO2TT0D0E`, `MC-MOMO-ATL-MXNBO3U0B32C`, `MC-MOMO-VOD-MXNBO4QV52AE`.
- App-path e2e probe (`.qa-temp/momo-e2e-report.json`): for each provider, `payProvisionedSubscription({method:"mobile_money"})` initiated, `checkZeliMobileMoneyStatus` returned `success`, signed `charge.success` webhook delivered twice → both `ignored` (already activated by verification; no double activation), repeat check `success`. Per provider: subscription `active` with `paidAt`, exactly one succeeded attempt with correct `method`/`network`, one processed event, one outbox row.
- Live UI probe (this browser QA): real billing page against the production build with TEST key. Invalid phone rejected client-side. First submit rejected by Paystack (`invalid_email_address`, HTTP 400) for the synthetic `@example.test` account — the attempt was recorded `rejected` with network `vod`, nothing charged, UI explained safely. With a valid-format account the charge succeeded: subscription `active` 14 Dec 2026 → 14 Jan 2027, GH₵99, one `succeeded` attempt (`mobile_money`/`mtn`).

Honest caveat: Paystack TEST auto-succeeds `/charge` with no handset prompt. These results prove the API contract, server-side verification, ledger and exactly-once activation — they do **not** prove real phone authorisation, pending→success/failed/expired transitions, or provider `display_text` behaviour on a live handset.

## Mocked / simulated coverage (not provider proof)

- Full suite: 207 files, **2359/2359 tests passed** (`.qa-temp/test-full2.log`). Payment suites `paystack-momo`, `paystack-otp-and-platform-notification`, `payment-intent-attempts`, `paystack-hosted-checkout` pass (82/82 when re-run after the wording fix). These cover pending/failed/expired paths, amount/currency/reference/tenant mismatch rejection, duplicate-webhook idempotency and OTP handling with simulated provider responses.
- `npx tsc --noEmit` exit 0; eslint on all touched files exit 0; `npm run build` exit 0 (`✓ Compiled successfully`, 24/24 static pages).

## Responsive browser QA

Production build served locally on `127.0.0.1:3100` (disposable `tests/e2e.db`, TEST key), synthetic pending-payment tenant signed in through the real admin login:
- Mobile (390×844): MoMo pre-selected, amount GH₵99 and reference shown, form renders, invalid phone blocked with a clear message, valid submit activates the subscription. No page-level horizontal overflow (only the pre-existing payment-history table scrolls inside its container).
- Tablet (768×1024) and desktop (1440×900): no unexpected overflow; billing state correct.
- Screenshots: `.qa-temp/momo-mobile.png` (viewport) — page-level overflow verified programmatically at all three sizes.

## Remaining blockers / limits

1. No real-handset MoMo authorisation proof (pending → success/failed/expired on MTN/AT/Telecel) — Paystack TEST cannot simulate a prompt. Requires a controlled LIVE small-amount phone test under owner authorisation, or Paystack sandbox handset simulation if available.
2. C1 (LIVE webhook proof) still pending owner evidence (`signingSecretConfigured: true` log line + LIVE ping on `WHK_46a54ce9`). The MoMo release inherits this gate: activation-by-webhook in production depends on it.
3. The isolated worktree shares `node_modules` with the quicktx sibling (symlink); the Prisma client was regenerated from this branch's schema. The sibling worktree must regenerate from its own schema before its next run (`maskedPhone` drift was this hazard biting earlier).
4. Test-mode email delivery is unconfigured locally (outbox rows stay `pending`) — notification delivery in production depends on the real mail provider config, not changed here.

## Recommended integration sequence (needs explicit owner authorisation; nothing pushed)

1. Commit the MoMo diff on a new dependent branch off `6c6c511` (do not rewrite shared branches PR #89–#91 heads).
2. Open a PR into the existing release chain (target `feat/maacash-permanent-owner-entitlement` or the then-current release head), CI must be green.
3. Merge in chain order #89 → #90 → #91 → MoMo PR under the existing C2 approval (C1 first, per the closure report), then apply production migrations including `20270201–20270203` (no new MoMo migration needed).
4. Post-deploy: owner-authorised LIVE phone test at the smallest package amount on MTN, then AT/Telecel, watching the webhook 200 and one activation each.
5. Keep `PAYSTACK_WEBHOOK_SIGNING_SECRET` unchanged during deploy (Report §5.7.6); do not restart blindly on a 401.

## Verdict

**CONDITIONAL** — ready for staging integration under owner authorisation; production release remains gated on (1) a real-handset MoMo authorisation check and (2) C1 LIVE webhook proof.
