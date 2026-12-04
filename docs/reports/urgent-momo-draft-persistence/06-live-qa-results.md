# 06 — Live QA results

Status: **not performed**. No result is claimed.

## Blocker

Live QA requires an authorised synthetic QA tenant, branch and MoMo agent
account on `https://maacash.bloomcoretech.com`. No such credentials were
available in this workspace. No production database read access was available.
Creating a production tenant or changing production data without a designated
QA identity was not done.

## Required scenarios (all pending)

1. New synthetic draft with conspicuous synthetic values.
2. Immediate resume; every value and reporting date visible.
3. Resume after logout and re-login.
4. Resume after browser restart.
5. Multi-day age using a QA-only backdated fixture.
6. Edit and save again; same draft record, no duplicate.
7. Submit once; correct figures and no duplicate financial records.
8. Post-submission protection.
9. Cross-tenant and cross-branch denial.

Local automated equivalents for persistence, precision, re-save, age,
submission, and tenant isolation are recorded in `04-automated-test-results.md`.
They are **not** a substitute for deployed-origin QA.
