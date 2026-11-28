# MaaCash Privacy Document Classification

**Date:** 2026-11-28
**Purpose:** decide what belongs on the public website, what must stay internal, and what belongs in business agreements.
**Categories:** **A** public privacy information · **B** internal privacy/security documentation · **C** business agreements.
**Status:** classification confirmed against the released tree and the rewritten working tree; **not deployed**.

---

## Headline findings

1. **No file named salt.md exists.** A recursive search of the working area (C:\Users\SAVIOUR\Documents\DScience\BIK Prestige Ent, including ignored files and every worktree) returns no such file; the only *salt* files are Next.js documentation in node_modules. Salt handling is described — without values — in category B documents (docs/privacy/RISK-INTELLIGENCE-RETENTION-AND-KEY-ROTATION.md, docs/privacy/PRE-DPC-READINESS.md). The local salt file .env.risk-intelligence.local is matched by .gitignore rule .env.*, was never committed, and does not currently exist in this worktree.
2. **The released public addendum DID expose implementation detail.** It printed the secret name RISK_INTELLIGENCE_SALT, the internal fields subjectKey, internalNote and sourceId, the algorithm HMAC-SHA256, and the phrases "managed secret store", "secret manager" and "adequacy finding" — on the public /privacy page. It also asserted "compliant with Act 843 sections 18(2), 28 and 30". This corrects the earlier claim that nothing sensitive appeared in public documentation: no secret **value** leaked, but secret and field **names** did. The addendum has been rewritten; two regression tests now fail if any of those identifiers return.
3. **No secret value appears in any tracked file.** The tracked occurrences of RISK_INTELLIGENCE_SALT are the variable name in configuration, code, tests and internal documentation. CI runs gitleaks v8.28.0 by image digest on every pull request.
4. **The public addendum is not a controlled instrument.** publicPrivacyAddendumSha256 is defined but is referenced by no agreement, no execution certificate and no test. The executed instruments are the separate templates in the same file; those remain byte-stable.
5. **No production secret was rotated.** No value was exposed, so rotation was neither required nor performed.

## A — Public privacy information (published on the website)

| Document | Purpose | Status |
|---|---|---|
| src/app/(marketing)/privacy/page.tsx | The public privacy notice | **Rewritten this task** — fifteen sections: operator, responsibility, enquiry data, business records, why, who can access, providers, protection, location, retention, cookies/sessions, rights, Shared Agent Risk Intelligence, contact and complaints, website/changes/related. Cookie description corrected to the real per-tab token model; Zeli disclosure made conditional on an actually-configured provider; retention no longer presented as a statutory mandate. |
| Shared Agent Risk Intelligence public addendum (renderPublicPrivacyAddendum in src/lib/risk-intelligence/legal-instruments.ts) | Plain-language public explanation of the shared register | **Rewritten this task** to ten plain-language sections with no secret name, no internal field name, no algorithm, no secret-store detail and no compliance claim; version PUBLIC_PRIVACY_ADDENDUM_VERSION = 2026.11-public-1, deliberately separate from LEGAL_INSTRUMENT_VERSION so agreements are not re-opened. |
| src/app/(marketing)/terms | Service terms notice | Unchanged; still linked from the privacy page and still not part of the reviewed legal-route set. |
| src/app/(marketing)/contact and pricing | Privacy contact route and enquiry form | Unchanged; the notice describes both. |

**Rule applied:** a public page may say *that* information is coded, separated, access-controlled, expired and audited. It may not say *how* the code is produced, name the secret, name an internal field, name a secret manager, or assert legal compliance.

## B — Internal privacy and security documentation (never public)

| Document | Purpose | Sensitive? | Action |
|---|---|---|---|
| docs/privacy/RISK-INTELLIGENCE-RETENTION-AND-KEY-ROTATION.md | Salt/key rotation and retention design | No values; design only | Keep internal |
| docs/privacy/PRE-DPC-READINESS.md | Readiness incl. salt/secret-provider configuration | Env names only | Keep internal |
| docs/privacy/RISK-INTELLIGENCE-CONFIGURATION.md | Deployment configuration of the risk engine | Internal identifiers | Keep internal |
| docs/privacy/SHARED-AGENT-RISK-INTELLIGENCE-PRIVACY-GOVERNANCE-REVIEW.md | Governance review | Internal analysis | Keep internal |
| docs/privacy/SHARED-RISK-ENGINEERING-REMEDIATION.md | Engineering remediation record | Internal | Keep internal |
| docs/privacy/RECORD-OF-PROCESSING-ACTIVITIES.md | Record of processing | Internal register | Keep internal |
| docs/privacy/SUBJECT-RIGHTS-OPERATIONS.md | Rights runbook | Internal procedures | Keep internal |
| docs/privacy/INCIDENT-RESPONSE-RUNBOOK.md | Incident and breach handling | Internal procedures | Keep internal |
| docs/privacy/POSTGRESQL-MIGRATION-REVIEW.md | Migration review | Internal | Keep internal |
| docs/privacy/CONTROLLED-LEGAL-INSTRUMENTS.md | Index and handling of controlled instruments | Internal | Keep internal |
| docs/privacy/COUNSEL_DPIA_DPO_DPS_REMOVAL_ADDENDUM.md | Records removal of approval gates | Internal | Keep internal |
| docs/privacy/ELECTRONIC-PARTICIPATION-AND-AGREEMENT-EXECUTION.md | Execution mechanics | Internal | Keep internal |
| docs/privacy/LEGAL-SOURCE-DISCREPANCIES.md | Known legal-source discrepancies | Internal — feeds section 6 | Keep internal |
| docs/privacy/RISK-INTELLIGENCE-PRE-PILOT-CHECKLIST.md | Pre-pilot checklist | Internal | Keep internal |
| docs/RETENTION_*.md (3 files), docs/SECURITY_AND_TEST_REPORT.md, OFFLINE-SECURITY-THREAT-MODEL.md, SECURITY.md, docs/PRIVACY_SECURITY_AND_DPO_DPS_AUDIT.md, docs/PRODUCTION_ENVIRONMENT_CONFIGURATION.md | Security posture, retention remediation, environment configuration | Internal operational detail | Keep internal |
| docs/security/THREAT_MODEL.md | Threat model | Internal; T-13 updated to the no-grandfathering policy | Keep internal |
| docs/pricing/PRICING-AND-ONBOARDING.md | Pricing and onboarding behaviour | Internal; grandfathering paragraph corrected | Keep internal |
| .env.example, .env.pilot.example | Value-free configuration templates | No | Keep tracked |
| src/lib/risk-intelligence/secret-provider.ts | Reads the secret store; embeds no values | No | Code, internal |
| **salt.md (hypothetical)** | Any document stating how a secret is derived, stored or rotated | — | **Does not exist. If ever created: category B, never public, never committed.** |

## C — Business agreements (contractual, confidential)

| Instrument (in src/lib/risk-intelligence/legal-instruments.ts) | Purpose | References it carries | Action |
|---|---|---|---|
| Joint Controller Agreement | Joint-controller terms for the Shared Register | Act 843 ss. 18, 19-22, 20(1)(e), 20(2)-(3), 28-31, 33, 35, 39, 43; Act 772; 180-day decay; 90-day scrub; 24-month disclosure de-identification; 6-year retention | Keep confidential; **citations flagged** (see section 6) |
| Single-Tenant Data Processing Addendum | Controller/processor terms for business records | Act 843 ss. 18(2), 28, 30, 31; NRCD 54 s.4; Act 772; 6-year retention | Keep confidential; citations flagged |
| Business Participation and Data-Sharing Terms | Eligibility, contribution standards, non-reliance, withdrawal | Act 772 | Keep confidential |
| Employee and Agent Privacy Notice | Notice delivered before signals | Act 843 s. 20(1)(e); rights cited as ss. 35, 33, 20(2)/39, 43 | Keep confidential; **s. 43 citation needs correction** |

## 6. Legal references — verification status

**Corrections made in the public rewrite:** complaints were cited to s. 43, which is "Compensation for failure to comply"; complaints and assessment are ss. 75-83 (s. 77 request for assessment, s. 78 determination). Blocking/erasure were cited to s. 33, which is correction; the blocking, erasure and destruction power is s. 44. Retention was presented as mandated by "NRCD 54 and Act 772 section 8"; NRCD 54 is the Limitation Act, 1972, so its six years is a limitation period, not a retention mandate. The cross-border wording promised a future "confirmation" and named an "adequacy finding"; it now states the present processor-safeguard and records duty.

**Verified from the Act:**

- s. 20 consent, justification and objection; s. 24 retention; s. 27 registration; s. 28 security measures; s. 30 processor security compliance; s. 31 breach notification ("as soon as reasonably practicable", no fixed hour limit); s. 33 correction; s. 35 access; s. 39 prevention of processing; s. 41 automated decisions; s. 43 compensation; s. 44 rectification, blocking, erasure and destruction; ss. 75-83 Commission complaints and enforcement.

**Flagged for qualified Ghanaian legal review:**

- Whether BloomCore is required to register under s. 27, and its current status — **not verified; no public claim is made**.
- The letter of the legitimate-interests basis: the instruments say s. 20(1)(e); the public addendum says s. 20(1).
- The sufficiency of the cross-border safeguards for US-hosted processing (ss. 18(2), 30(4), 47(1)(g)).
- The contractual citations to NRCD 54 s. 4 and Act 772 s. 8.
- The 72-hour internal breach target and the 12-hour party-notification target.
- The 3-business-day acknowledgement, 21-day resolution and 14-day extension figures (BloomCore service commitments, labelled as such).

## 7. Exposure checks performed

- .env.risk-intelligence.local: matched by .gitignore rule .env.*; git log --all -- .env.risk-intelligence.local returns nothing; file absent from this worktree.
- Tracked .env* files: .env.example and .env.pilot.example only, both value-free.
- Gitleaks v8.28.0 (pinned image digest) runs on every pull request in .github/workflows/ci.yml.
- git grep for RISK_INTELLIGENCE_SALT across the tracked tree returns only the variable name, never a value.
- The public addendum regression test asserts the rendered text contains none of: RISK_INTELLIGENCE_SALT, secret manager, subjectKey, internalNote, sourceId, digest, hash, HMAC, pseudonymisation key, salt.

## 8. What is not done

- **Not deployed and not live-verified.** No Render CLI, Render API key or production DATABASE_URL was available.
- The internal docs/privacy set was classified, not rewritten.
