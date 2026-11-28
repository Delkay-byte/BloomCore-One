# MaaCash Privacy Document Classification

**Date:** 2026-11-28
**Purpose:** decide what belongs on the public website, what must stay internal, and what belongs in business agreements — before the privacy notice rewrite.
**Categories:** **A** public privacy information · **B** internal privacy/security documentation · **C** business agreements.

---

## Headline findings

1. **No file named `salt.md` exists.** Salt handling is documented — without values — inside internal documents (`docs/privacy/RISK-INTELLIGENCE-RETENTION-AND-KEY-ROTATION.md`, `docs/privacy/PRE-DPC-READINESS.md`): design only, e.g. "No key, salt, hash input or hash output is logged"; the local salt lives in `.env.risk-intelligence.local`, which is git-ignored (`.env.*`) and has never been committed. No actual salt, key or secret value is present in any tracked file.
2. **No sensitive values found in public-facing documentation.** The internal security documents describe mechanisms without reproducing secrets. The CI secret scan (working tree and full history) passes on every pull request, which independently corroborates this.
3. **Two tracked `.env` files are safe templates** (`.env.example`, `.env.pilot.example` — no real values). `src/lib/risk-intelligence/secret-provider.ts` is implementation code (reads env; no values).
4. **Git-history exposure:** none identified. Nothing requires rotation on the evidence available; this is an evidence-based statement as of this date, not a guarantee.

## A — Public privacy information (published on the website)

| Document | Purpose | Status |
|---|---|---|
| `src/app/(marketing)/privacy/page.tsx` | The public privacy notice | **Rewritten this task** — reorganised into the fifteen agreed sections, plain language, processing locations disclosed, Zeli external-AI disclosure added, Google Fonts sentence reduced to one plain sentence without the typeface name, legal references kept non-citation (plain-language rights) |
| SARI public addendum text (`renderPublicPrivacyAddendum` in `src/lib/risk-intelligence/legal-instruments.ts`) | Operative public addendum for Shared Agent Risk Intelligence | **Kept verbatim** — it is a hash-anchored controlled instrument whose text must match executed agreements; a plain-language summary was added around it on the privacy page instead of rewriting the instrument |
| `src/app/(marketing)/terms` | Service terms notice | unchanged; linked from privacy |

## B — Internal privacy and security documentation (never public)

| Document | Purpose | Contains sensitive information? | Recommended action |
|---|---|---|---|
| `docs/privacy/RISK-INTELLIGENCE-RETENTION-AND-KEY-ROTATION.md` | Salt/key rotation and retention design | No values; design only | Keep internal |
| `docs/privacy/PRE-DPC-READINESS.md` | Pre-commissioning readiness incl. salt/secret-provider configuration | No values; references env names only | Keep internal |
| `docs/privacy/RISK-INTELLIGENCE-CONFIGURATION.md` | Deployment configuration of the risk engine | Internal identifiers | Keep internal |
| `docs/privacy/SHARED-AGENT-RISK-INTELLIGENCE-PRIVACY-GOVERNANCE-REVIEW.md` | Governance review | Internal analysis | Keep internal |
| `docs/privacy/SHARED-RISK-ENGINEERING-REMEDIATION.md` | Engineering remediation record | Internal | Keep internal |
| `docs/privacy/RECORD-OF-PROCESSING-ACTIVITIES.md` | ROPA | Internal register | Keep internal (summary-level content may later inform a public summary — separate authorisation) |
| `docs/privacy/SUBJECT-RIGHTS-OPERATIONS.md` | Data-subject rights runbook | Internal procedures | Keep internal |
| `docs/privacy/INCIDENT-RESPONSE-RUNBOOK.md` | Incident and breach handling | Internal procedures | Keep internal |
| `docs/privacy/POSTGRESQL-MIGRATION-REVIEW.md` | Database migration review | Internal | Keep internal |
| `docs/privacy/CONTROLLED-LEGAL-INSTRUMENTS.md` | Index and handling of controlled instruments | Internal | Keep internal |
| `docs/privacy/COUNSEL_DPIA_DPO_DPS_REMOVAL_ADDENDUM.md` | Records the deliberate removal of approval gates | Internal | Keep internal |
| `docs/privacy/ELECTRONIC-PARTICIPATION-AND-AGREEMENT-EXECUTION.md` | Execution mechanics | Internal | Keep internal |
| `docs/privacy/LEGAL-SOURCE-DISCREPANCIES.md` | Known legal-source discrepancies | Internal — **feeds the legal-review flag below** | Keep internal |
| `docs/privacy/RISK-INTELLIGENCE-PRE-PILOT-CHECKLIST.md` | Pre-pilot checklist | Internal | Keep internal |
| `docs/RETENTION_*.md` (3 files), `docs/SECURITY_AND_TEST_REPORT.md`, `OFFLINE-SECURITY-THREAT-MODEL.md`, `SECURITY.md`, `docs/PRIVACY_SECURITY_AND_DPO_DPS_AUDIT.md`, `docs/PRODUCTION_ENVIRONMENT_CONFIGURATION.md` | Security posture, retention remediation, environment configuration | Internal operational detail | Keep internal |
| `.env.example`, `.env.pilot.example` | Safe configuration templates (no values) | No | Keep tracked |
| `src/lib/risk-intelligence/secret-provider.ts` | Implementation (reads secret store; embeds no values) | No | Code, internal by nature |

## C — Business agreements (contractual, confidential)

| Instrument (in `src/lib/risk-intelligence/legal-instruments.ts`) | Purpose | Legal references it carries | Recommended action |
|---|---|---|---|
| Single-Tenant Data Processing Addendum | Controller ↔ processor responsibilities for ordinary business records | Act 843 ss. 18(2), 20, 28, 30, 31; NRCD 54 s.4; Act 772 (electronic execution); 6-year retention | Keep confidential; references flagged for qualified Ghanaian legal review (§ below) |
| Shared Agent Risk Intelligence Participation Agreement | Joint-controller arrangement for the Shared Register | Act 843 ss. 18, 19–22, 20(1)(e), 20(2)–(3), 28–31, 33, 35, 39, 43; Act 772; 180-day signal decay; 90-day scrub; 24-month disclosure de-identification; 6-year agreement retention | Keep confidential |
| Employee and Agent Privacy Notice (Instrument 3) | Notice delivered to agents/employees before signals | Act 843 s. 20(1)(e) | Keep confidential |

## Legal references — verification status

The contractual instruments cite **Act 843 ss. 18, 19–22, 20(1)(e), 20(2)–(3), 28, 30, 31, 33, 35, 39, 43**, **NRCD 54 s.4** and **Act 772** (electronic transactions; s.8 for one retention citation). The public notice itself cites **no section numbers** — it states rights in plain language, which is accurate without needing citation verification.

What was checked from authoritative general knowledge of Act 843:

- The rights described publicly (access, correction, blocking/erasure, objection, DPC complaints) correspond to rights the Act grants data subjects. ✓
- The processor/joint-controller framing used publicly matches the instruments. ✓

What **could not be confidently verified offline** and is therefore flagged for qualified Ghanaian legal review rather than asserted:

- The exact section numbering and wording cited in the contractual instruments (ss. 18, 20(1)(e), 20(2)–(3), 28–31, 33, 35, 39, 43) — including whether "legitimate interests" is correctly grounded in s. 20(1)(e) for this processing.
- Cross-border transfer requirements and safeguards for US-hosted processing (the public notice now discloses the location factually and states that safeguards apply; the legal adequacy of the arrangement needs counsel sign-off).
- Whether the NRCD 54 / Act 772 retention citations are correctly applied to this business model.
- Whether any DPC registration/approval claim is warranted — **no such claim is made anywhere public**, and none should be added until verified.

The 3-business-day acknowledgement, 21-day resolution and 14-day extension figures are **BloomCore service commitments**, not statutory deadlines; the rewritten notice labels them "our response targets" to keep statutory and internal obligations distinct. The 72-hour breach figure is an internal operational target inside the agreements.

## Git-history and exposure checks performed

- `.env.risk-intelligence.local` (local salt): git-ignored via the `.env.*` rule; no `.env` value file has ever been committed (history check for added `*.env*` paths returns only documentation commits).
- Full-history secret scanning runs in CI on every PR and passes.
- No salt, key or secret value appears in any tracked markdown file.
