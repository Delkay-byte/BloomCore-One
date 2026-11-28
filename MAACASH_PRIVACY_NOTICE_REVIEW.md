# MaaCash Privacy Notice Review

**Date:** 2026-11-28
**Branch:** docs/maacash-privacy-and-madave-demo-account
**Status:** notice and addendum rewritten and tested in the working tree; **not deployed**.
**Companions:** MAACASH_PRIVACY_DOCUMENT_CLASSIFICATION.md, MAACASH_SUBSCRIPTION_GATING_DIAGNOSTIC.md, MAACASH_GLOBAL_SUBSCRIPTION_ENFORCEMENT_REPORT.md.

---

## 1. Defects found in the released notice

Each item below was confirmed in the released source before anything was changed.

| # | Defect | Evidence | Severity |
|---|---|---|---|
| 1 | The public addendum rendered on /privacy printed the internal secret name RISK_INTELLIGENCE_SALT, the internal fields subjectKey, internalNote and sourceId, the algorithm HMAC-SHA256, and the phrases "managed secret store" / "secret manager". | git show HEAD:src/lib/risk-intelligence/legal-instruments.ts — the rendered strings contained all of these. | High — internal security implementation on a public page. |
| 2 | The same public page also asserted that processing was "compliant with Act 843 sections 18(2), 28 and 30" and relied on "an adequacy finding or appropriate safeguards". | Same file, hosting sentence. | High — an unverified legal-compliance claim. |
| 3 | Three different instrument texts (joint-controller agreement, processing addendum extract, employee notice) were concatenated into the public addendum, so a visitor read contractual clauses containing placeholder syntax and internal document names. | Same file, renderPublicPrivacyAddendum before the rewrite. | Medium — unreadable and risks unresolved placeholders. |
| 4 | The cookie section said the platform "uses its own session cookies" and that "different roles use separate session cookies". Production never writes an auth cookie: the token travels in the x-bloomcore-tab-session header and lives in service-worker memory; the cookie writes in src/lib/auth.ts are guarded by allowLegacyCookieSessions(), which requires NODE_ENV=test. | src/lib/auth.ts:292-353, src/middleware.ts:158-195, src/app/api/auth/tab/assertion/route.ts. | High — the description was factually wrong. |
| 5 | Complaint route was cited as Act 843 s. 43. In the Act, s. 43 is "Compensation for failure to comply"; the complaint and assessment procedure sits in the Commission-enforcement part (ss. 75-83, including s. 77 "Request for assessment" and s. 78 "Determination by the Commission"). | Act 843 text, table of contents and section headings. | Medium — wrong legal route. |
| 6 | Blocking and erasure were cited to s. 33. s. 33 is correction; blocking, erasure and destruction are s. 44. | Act 843 headings. | Medium. |
| 7 | Retention was justified by "NRCD 54 and Act 772 section 8". NRCD 54 is the Limitation Act, 1972 — its six years is a limitation period for contract claims, not a statutory retention mandate. Act 772 s. 8 (electronic-records retention) was not verified. | Act 843 / NRCD 54 identification. | Medium — retention was described as legally mandated when it is not. |
| 8 | Cross-border wording said the arrangement "will be confirmed against the requirements of Act 843 as the service scales", implying a future obligation rather than a present one, and named an "adequacy finding" as the mechanism. Act 843 contains no general transfer prohibition; it requires processor compliance and disclosure of transfer countries at registration. | Act 843 ss. 18(2), 30(4), 47(1)(g). | Medium. |
| 9 | A companion review asserted the external AI provider "is configured in this deployment" because DEEPSEEK_API_KEY exists. render.yaml does not declare that variable, so the claim was unverified. | render.yaml; no DEEPSEEK_API_KEY entry. | Medium — a claim about live configuration that the repository cannot support. |
| 10 | The notice introduced the addendum as "rendered from the same controlled source as the participation instruments". After the rewrite this is no longer true and was removed. | src/app/(marketing)/privacy/page.tsx. | Low. |

Nothing in items 1-3 required key rotation: no secret **value** was ever exposed. What leaked was the **name** of a secret and the **names of internal fields**, which is an information-disclosure and design-hygiene problem, not a credential compromise. No production secret was rotated, per instruction.

## 2. The rewritten public notice — fifteen sections

src/app/(marketing)/privacy/page.tsx now reads, in order:

1. **Who operates MaaCash** — company, registration number, and the plain statement that business records belong to the business.
2. **Who is responsible for business records** — controller / processor / joint-controller split in everyday words.
3. **Information collected when you request an account** — the enquiry form fields, why, the Turnstile check, and that nothing is sold.
4. **Information created when a business uses MaaCash** — the operational records the product exists to hold.
5. **Why the information is used** — per-category purpose bullets.
6. **Who can access the information** — role scoping, branch isolation, staff limits, audit trail.
7. **Services used to run the platform** — hosting, database, email, payments, bot protection, external AI, each by category.
8. **How information is protected** — password hashing, encryption in transit, least privilege, audit, without implementation detail.
9. **Where information is processed** — United States (Render Oregon, Neon us-east-2), with the processor-safeguard and records duty stated.
10. **How long information is kept** — during subscription, the financial-records period, the six-year limitation alignment, and the rule that restriction never deletes records.
11. **Cookies, sessions and device storage** — corrected: per-tab in-memory token, no persistent auth cookie, server-side revocation, inactivity limits, offline device storage.
12. **Your privacy rights** — access, correction, blocking/erasure, objection, human review, and the 3-business-day / 21-day / 14-day targets labelled as service targets.
13. **Shared Agent Risk Intelligence** — plain-language explanation, then the rewritten ten-section public addendum.
14. **Contact information and complaints** — the owner-approved email address and the Commission's published channels.
15. **This website / changes / related** — no analytics or tracking, external font service, update rule, links.

The page ends with the existing scope note: not a certification, regulatory approval or security guarantee.

## 3. Verification against the implementation

| Notice statement | Verified against | Result |
|---|---|---|
| No analytics, tracking pixels or advertising code on public pages | src/app/(marketing)/**, no analytics package in package.json | Holds. |
| Public pages set no session cookie | No cookie write on marketing routes; only the enquiry form stores anything | Holds. |
| Sign-in does not rely on a persistent cookie | src/lib/auth.ts (createModuleSession never writes a cookie in production), src/middleware.ts header-only resolution | Holds; corrected wording. |
| A session is bound to one workspace and cannot be used as another | claimsMatchModule, per-module assertion | Holds. |
| Sessions end on sign-out, after inactivity and at fixed limits | SESSION_POLICY, validateSessionTiming, revokeSession | Holds. |
| Offline records stay on the device until sync | src/lib/offline/device-store.ts (IndexedDB), offline sync | Holds; the disclosure is conditional on the feature being enabled. |
| Zeli sends a limited package externally, may process outside Ghana, and cannot move money | src/lib/zeli/deepseek-client.ts, Zeli gateway tool restrictions | Code holds. **Whether the provider is configured in the live deployment is unverified** (DEEPSEEK_API_KEY absent from render.yaml), so the notice says "where BloomCore has configured an external AI provider". |
| Hosting providers and regions | render.yaml (Oregon), docs/NEON-RENDER-DEPLOYMENT.md (Neon AWS us-east-2) | Holds — both in the United States. |
| Password hashes only | hashPassword / verifyPassword | Holds. |
| Enquiry form fields and purpose | pricing enquiry action and model | Holds. |
| Breach notification | Internal operational target, stated as a target not a deadline | Holds. |

## 4. Shared Agent Risk Intelligence addendum

The addendum was **rewritten**, not kept verbatim. The earlier justification for keeping it ("a hash-anchored controlled instrument whose text must match executed agreements") does not apply to this text: publicPrivacyAddendumSha256 is defined but referenced by no agreement, no execution certificate and no test, so the public addendum is not part of any executed instrument. The executed instruments are the separate templates in the same file and are unchanged.

The ten-section rewrite keeps every safeguard, in ordinary words:

- coded reference instead of a name; coding key held separately and never disclosed;
- 20 active eligible businesses, 3 independent contributors, 2 independent same-category reporters, and query-only businesses never counting;
- 180-day expiry, 90-day scrub of identifying references and notes, 24-month disclosure-log de-identification;
- challenge, fail-closed freeze while a case is open, human review, fair opportunity to respond;
- a signal is not proof of theft, fraud or misconduct and must not be the only basis for an employment decision;
- role- and business-scoped access, audit trail, breach notification under s. 31 with the 72-hour figure labelled an internal target.

Removed: RISK_INTELLIGENCE_SALT, subjectKey, internalNote, sourceId, HMAC-SHA256, "managed secret store", "secret manager", "adequacy finding", the contractual placeholder text, and the "compliant with Act 843" assertion.

Two regression tests now pin this: one asserts the rendered addendum contains none of those identifiers, the other asserts the safeguards and the corrected citations are still present and that "(s. 43)" never appears.

## 5. Secrets and implementation-specific documents

**salt.md does not exist.** A recursive search of the whole working area (C:\Users\SAVIOUR\Documents\DScience\BIK Prestige Ent, including ignored files and all worktrees) finds no file with that name; the only *salt* files are Next.js documentation inside node_modules.

The *class* of document the instruction protects — anything that states how a secret is derived, stored or rotated — is classified **B (internal)** and must never be published. The specific failure found here was that the released public addendum named the secret and the internal fields. That is now fixed and pinned by test.

Checks performed:

- .env.risk-intelligence.local is matched by .gitignore rule .env.* and was never committed (git log --all -- .env.risk-intelligence.local is empty). The file does not currently exist in this worktree.
- The only tracked .env* files are .env.example and .env.pilot.example, both value-free templates.
- CI runs gitleaks v8.28.0 by image digest on every pull request (.github/workflows/ci.yml).
- No secret value appears in any tracked file; the tracked occurrences of RISK_INTELLIGENCE_SALT are the variable **name** in configuration, code, tests and internal documentation.

## 6. Legal accuracy

**Corrected in this change:** complaints no longer cite s. 43; blocking/erasure cites s. 44; access cites s. 35; correction cites s. 33; objection cites s. 39; lawful basis cites s. 20(1); breach cites s. 31; retention is described as a limitation-period alignment, not a statutory mandate; cross-border wording no longer promises a future "confirmation" or names an "adequacy finding".

**Verified from the Act's text and headings:**

| Provision | Subject |
|---|---|
| s. 20 | Consent, justification and objection (s. 20(1) includes legitimate interests) |
| s. 24 | Retention of records |
| s. 27 | Registration of data controllers |
| s. 28 | Security measures |
| s. 30 | Data processor to comply with security measures |
| s. 31 | Notification of security compromises — "as soon as reasonably practicable", no fixed hour limit |
| s. 33 | Correction of personal data |
| s. 35 | Right of access |
| s. 39 | Right to prevent processing |
| s. 41 | Automated decision-making |
| s. 43 | Compensation for failure to comply |
| s. 44 | Rectification, blocking, erasure and destruction |
| ss. 75-83 | Complaints, assessment and enforcement by the Commission |

**Open items requiring qualified Ghanaian legal review:**

1. **Registration under s. 27.** BloomCore's registration status was not verified. No public page claims registration, approval or certification. If registration is required and not in place, that is a compliance gap independent of this notice.
2. **The lawful-basis letter.** The instruments cite s. 20(1)(e) for legitimate interests; the public addendum cites s. 20(1) without the letter. Counsel should confirm the letter.
3. **Cross-border.** ss. 18(2), 30(4) and 47(1)(g) support the processor-safeguard and records duty the notice now states; counsel should confirm that no further transfer mechanism is needed for US processing.
4. **NRCD 54 and Act 772 s. 8.** The instruments still cite both inside the contractual retention clause. The public notice no longer presents either as a retention mandate. Counsel should confirm or remove the contractual citations.
5. **The 72-hour breach target.** It is an internal target, and the notice says so. s. 31 imposes no fixed hour limit, so the wording is defensible; counsel should confirm the phrasing.
6. **The 3-business-day / 21-day / 14-day service targets.** These are commitments, not statutory deadlines, and are labelled as such.

## 7. Test evidence

npx vitest run tests/legal-instruments.test.ts tests/public-site-cleanup.test.ts tests/subscription-gate-middleware.test.ts tests/subscription-reminders.test.ts tests/madave-demo-exemption.test.ts tests/dashboard-access-states.test.ts

Result: **6 files, 69 tests passed** (2026-11-28).

Full gate: typecheck passed; lint 0 errors (217 pre-existing warnings); unit suite 187 files / 2,148 tests passed; PostgreSQL suite 15 files / 61 tests passed on a disposable local database; production build passed; mobile-Chromium end-to-end suite 21 tests passed.

## 8. What is not done

- **Not deployed.** No Render CLI, no Render API key and no production DATABASE_URL were available, so the page has not been published and no live verification was possible. The notice must be re-verified against the live page after the protected deployment.
- The docs/privacy/* internal set was re-read and classified but not rewritten; it is category **B** and out of scope for publication.
