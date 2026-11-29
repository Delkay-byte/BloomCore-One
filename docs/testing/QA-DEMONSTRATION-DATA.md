# QA / demonstration business — data specification

Status: **specification complete, generator not yet committed.** The dedicated
QA business cannot be created from this repository alone: it needs an owner-
provisioned database and owner-chosen administrator credentials. This document
fixes exactly what will be created, how it is verified at three levels, and
what must never be created, so the work is repeatable and reviewable rather
than improvised.

## 1. Purpose

A single, obviously-synthetic business that lets an owner, an auditor or a
prospective customer see the controls working on realistic volumes — without
touching a real customer, a real cedi or the real Madave account.

## 2. Safety rules (non-negotiable)

1. **Synthetic only.** No real names, phone numbers, Ghana Card numbers or
   account numbers. Every customer name is drawn from a fixed synthetic list;
   every phone number uses the reserved `000` block.
2. **A separate tenant.** Code `QA-DEMO`, name `MaaCash Demonstration Co.
   (synthetic)`. It never shares a tenant with a paying customer.
3. **Never production.** The generator refuses to run when `NODE_ENV` is
   `production`, when `DATABASE_URL` contains a known production host, or when
   `QA_DEMO_CONFIRM` is not `CREATE_SYNTHETIC_DEMO_TENANT`.
4. **Credentials are never printed, logged, committed or seeded as literals.**
   The administrator is created with a random password from the owner's secret
   manager (or an invite flow), marked `mustChangePassword`; the generator
   prints only the account's email and the instruction to reset it. This is
   the difference between a demo and a back door.
5. **Reset is one command** and only ever deletes rows whose tenant is
   `QA-DEMO`.

## 3. Dataset

| Dimension | Volume | Shape |
| --- | --- | --- |
| Branches | 5 | Accra Central, Kumasi Adum, Takoradi Market, Tamale Lamashegu, Cape Coast Kotokuraba |
| Staff | 1 owner-admin, 3 branch supervisors, 5 collectors | One administrator short of a second approver, so the break-glass path is demonstrable; a second admin is added only for the maker-checker demo |
| Customers | 100 | 100 synthetic names, one Susu account each |
| Cycles | 100 | One active cycle per account, 31 days, GH₵10 and GH₵20 daily tiers |
| Contributions | 520 | Spread across 60 days, 5 channels, ~4% reversed with a reason |
| Withdrawals | 60 | Commission taken, 3 pending a second approval, 2 rejected |
| Remittances | 20 | 15 clean, 5 with a declared/expected variance |
| Daily accounts | 60 | 12 with an approved correction, 3 with a pending correction |
| Disputes | 10 | Mixed: 4 open, 2 under review, 2 upheld, 2 declined |
| Discrepancies | 15 | 9 resolved, 6 open, spread over 5 remittances |
| Financial approvals | 6 | 3 pending, 1 consumed, 1 rejected, 1 expired |
| Audit rows | 900+ | One per money movement, plus security events |

Money is integer pesewa throughout. Totals are derived from the rows, never
hand-written, so the demo ledger balances by construction.

The data is generated from a fixed seed, so every run produces the same
figures. A reviewer can therefore say "the Kumasi branch should show GH₵1,240
collected" and be right every time.

## 4. Three-level evidence matrix

Every claim about the platform is evidenced at the level where it can actually
be observed. A screenshot is not engineering evidence, and a unit test is not
business evidence.

| Level | Question it answers | Evidence | Where it lives |
| --- | --- | --- | --- |
| **Engineering** | Does the control behave correctly under adversarial conditions? | Unit, PostgreSQL and Playwright suites: maker-checker, self-approval, expiry, replay, cross-tenant identity, audit update/delete/truncate refusal | `tests/`, `npm test`, `npm run test:pg`, `npm run test:e2e` |
| **Operational** | Can an administrator actually run the business with these controls? | A scripted walkthrough on the QA business: request a withdrawal, refuse self-approval, approve with step-up, see the audit row; correct a daily account; watch an approval expire | This document, §5 |
| **Business** | Do the numbers an owner reads match the movements that happened? | The QA ledger's derived totals reconciled against the branch and tenant reports, plus the audit trail for each movement | `docs/testing/` evidence pack, produced from the QA tenant only |

A capability is not reported as accepted on engineering evidence alone: the
operational walkthrough must reproduce it, and the business totals must agree.

## 5. Demonstration script (operational evidence)

1. Sign in as the QA administrator. Open **Susu → Withdrawals**.
2. Request a GH₵50 withdrawal on a customer with a GH₵60 balance. The request
   is held: the screen states that a second administrator must approve it.
3. Attempt to approve it as the same administrator. The action is refused —
   self-approval is not a UI trick.
4. Sign in as the second QA administrator, open **Financial approvals**, approve
   with step-up. The posting appears once in the ledger.
5. Open the audit trail: one row, with the approver, the requester, the payload
   hash and the policy version ids.
6. Repeat the approval. The system refuses: the approval is consumed.
7. Correct a daily account. The correction is held until a second
   administrator approves it, and the applied figures are the snapshotted ones.
8. Leave an approval to expire (or age one in the QA database). It cannot be
   approved or applied afterwards, and the requester must raise a new request.
9. Reconcile the branch totals against the ledger. They agree.

## 6. Credential safety

- The QA administrator's password is supplied by the owner through the
  environment or a secret manager and is never written into the repository,
  the seed output or a screenshot.
- Screenshots used in a demo are taken with the QA tenant only, and are
  checked for session tokens, email addresses and phone numbers before they
  leave the machine.
- The QA tenant is disabled (`status = suspended`) when it is not being used,
  so a stale demo login is not a standing door.

## 7. What the generator must do when it is committed

1. Refuse to run outside an explicit `QA_DEMO_CONFIRM`.
2. Create or reset only tenant `QA-DEMO`, in one transaction.
3. Emit a summary of row counts and the derived totals, which the business
   evidence pack then checks.
4. Never print a password, a token or a session cookie.
5. Be covered by a test that asserts the volume contract (at least 500
   transactions, 10 disputes, 15 discrepancies) on a disposable database.
