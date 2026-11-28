# MaaCash Privacy Notice Review

**Date:** 2026-11-28
**Scope:** the public privacy notice (`/privacy`), the Shared Agent Risk
Intelligence public addendum, and the internal/legal documentation that
surrounds them. Companion documents:
`MAACASH_PRIVACY_DOCUMENT_CLASSIFICATION.md` (file-by-file classification) and
`MAACASH_SUBSCRIPTION_GATING_DIAGNOSTIC.md`.

---

## 1. What the review found in the previous notice

The previous notice was accurate and already plain-language in most sections.
Its gaps against the agreed fifteen-section structure:

| Gap | Action taken |
|---|---|
| No "how information is protected" section | Added: hashing, role-gated access, audit trail, encryption in transit, staff access limits |
| No "who can access the information" section (one buried sentence) | Added explicitly, including branch isolation and role scoping |
| No "why the information is used" statements | Added per category ("these records are the product itself…") |
| No processing-location disclosure | Added: servers and database outside Ghana (United States); cross-border flagged for legal confirmation |
| No Zeli external-AI disclosure | Added: only when enabled; sends a tightly limited summary (no conversations, names, records, exact values, dates, identifiers or free text) to an external AI provider; cannot move money; access controlled by the business |
| SARI addendum placed second, before basic context | Moved after the operational sections, preceded by a plain-language explanation |
| Google Fonts sentence with implementation detail | Reduced to one plain sentence ("loads its typeface from an external font service"), no typeface name |
| 3-business-day / 21-day / 14-day figures presented without distinction | Relabelled "our response targets — service commitments, not statutory deadlines" |
| Retention section lacked the general rule | Added: kept while subscribed + the period Ghanaian law requires for financial/business records; restriction never becomes deletion |

## 2. What was verified against the deployed implementation

| Notice claim | Verified against |
|---|---|
| Role cookies, separate per surface, no cross-role reuse | `src/middleware.ts` + deployment configuration (five distinct cookies; platform boundary isolated) |
| Short-lived in-memory security token | `public/tab-session-sw.js` + `src/lib/security/tab-assertion.ts` (service-worker-held, ≤120 s, never persisted) |
| Sessions end after inactivity and fixed limits | Session configuration and middleware |
| Offline records in device browser storage until sync | `OFFLINE-ARCHITECTURE.md` + offline sync implementation |
| Zeli sends a limited package externally | `src/lib/zeli/deepseek-client.ts`: "Only an allow-listed insight package is sent: no conversation, names, records, exact values, dates, identifiers or free user text"; provider active when `DEEPSEEK_API_KEY` is configured (it is, in this deployment) |
| Zeli cannot move money | Zeli gateway/tool restrictions in `src/lib/zeli/` |
| Providers list (hosting, database, email, Paystack, Cloudflare) | `render.yaml`, `docs/NEON-RENDER-DEPLOYMENT.md`, billing and Turnstile integrations |
| Enquiry form fields and purpose | Pricing enquiry implementation |
| Password hashes only | Auth implementation |

## 3. What was deliberately NOT included

- Any typeface name or font-served-from detail beyond the single plain sentence (assessed: the material fact is that an external service is contacted; the font name is implementation trivia).
- Any internal identifier: secret names, env names, database fields, HMAC details, key-rotation internals, the `RISK_INTELLIGENCE_SALT` name, network thresholds' exact figures beyond what the operative instrument already states.
- Any section number of Act 843 (rights are stated in plain language; citations live in the contractual instruments and are flagged for review).
- Any DPC registration/approval claim — none exists and none may be added without verification.

## 4. Shared Agent Risk Intelligence addendum

**Kept verbatim, with a plain-language summary added around it.** The
addendum is a hash-anchored controlled instrument: its text must match the
executed participation agreements byte-for-byte, so rewriting it in place
would break the instrument model. Instead, the notice now explains in
ordinary words what the programme does, that a signal is not proof of
misconduct, that it cannot automatically decide dismissal/suspension/refusal,
and that challenge, correction and human review exist — then renders the
operative text.

All substantive safeguards verified present in the controlled source:
pseudonymisation, independent-contributor thresholds, minimum participation
threshold, category-matching floor, query-only exclusion, 180-day signal
expiry, post-expiry scrubbing, disclosure-log de-identification, 24-hour
fail-closed subject freeze, 3-business-day acknowledgement / 21-day
resolution targets, human review and fair response, employment
non-reliance restrictions, 12-hour party breach notification.

No secret values, salt names, key-rotation internals, internal database
fields or source-code references are exposed by the notice or the summary.

## 5. Legal review status

- **Verified as accurate (plain-language level):** the rights list, the
  controller/processor/joint-controller framing, the DPC complaint route.
- **Flagged for qualified Ghanaian legal review** (recorded in
  `MAACASH_PRIVACY_DOCUMENT_CLASSIFICATION.md`): the section citations inside
  the contractual instruments (ss. 18, 19–22, 20(1)(e), 20(2)–(3), 28–31, 33,
  35, 39, 43; NRCD 54 s.4; Act 772); the cross-border arrangement for
  US-hosted processing; the NRCD 54 / Act 772 retention citations.
- **No incorrect reference was carried into the public notice**, because the
  public notice cites no sections at all.
- **No DPC approval/registration claim exists.**

## 6. What changed vs what was preserved

- Preserved: every accurate statement of the previous notice; the controlled
  addendum; the privacy contact mechanism (`getRiskOrganisationConfig` with
  the approved fallback email); the honest scope footer ("not a
  certification, regulatory approval or security guarantee").
- Removed: the Google Fonts implementation sentence (replaced with a plain
  one); the mid-notice position of SARI; the unlabelled deadline figures.
- Added: protection, access, purpose, processing-location, Zeli disclosure
  and retention-rule sections; the everyday-language SARI summary; the
  "service commitments, not statutory deadlines" distinction.
