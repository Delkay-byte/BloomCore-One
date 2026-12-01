# Platform manual (offline) subscription payments

Operator runbook for recording a business payment that arrived outside Paystack
(cash, bank transfer, mobile money to the business account, cheque) and
activating the package from that record.

Scope: platform superadmins only, at **Platform console → Billing → Record
manual payment**. Businesses cannot record their own manual payment.

## What the record contains

A manual payment is a first-class subscription payment row, not a note:

| Field | Meaning |
| --- | --- |
| Business | The exact tenant; the typed business code must match it. |
| Package | An active, public, non-add-on package. The amount is the published price and cannot be edited. |
| Term | `monthly` or `annual`; the period end is one calendar interval after the start. |
| Method | cash, bank transfer, mobile money, cheque, other, or "not recorded". |
| Payment date | The real date the money arrived. **If it cannot be established, it stays unknown** (`paymentDateUnknown`); the system never guesses a date. |
| Reference | The provider/bank reference. **If none was supplied, it stays not supplied** (`referenceUnavailable`); the system never invents one. |
| Confirmation basis | `owner_attested` (platform owner states the money was received) or `independently_verified` (a bank/provider statement was checked). |
| Reason | Mandatory free-text justification, minimum 10 characters. |
| Recorded at | Server timestamp of the recording act, always stored. |
| Recorded by | The platform admin's e-mail, always stored. |

The stored `providerReference` is `manual:<uuid>`, so a manual row can never be
confused with a Paystack reference. `paidAt` is null when the date is unknown;
reporting shows "Payment date not recorded" and the recorded timestamp instead
of pretending the payment happened today.

## Activation rules

Recording a manual payment and activating the package happen in **one database
transaction**:

1. A package with a live paid period cannot be replaced by a manual payment; use
   renewal/plan change instead. This prevents a manual record from silently
   discarding paid time.
2. A second confirmed manual payment for a business whose current period is
   still live is refused ("...already covers this business").
3. The period starts at the later of now and the current period end for the same
   package, so an early renewal extends rather than overlaps.
4. Earlier `active`/`cancelled` attempt rows for the tenant are superseded (kept
   for history, never deleted).
5. `ZeliEntitlement` is upserted with the later expiry, so Zeli analytics stays
   available for the paid term.
6. Audit events `subscription.manual_payment_recorded`, `subscription.activated`
   and (when granted) `subscription.entitlement_override_granted` are written
   after the commit.

An `idempotencyKey` derived from tenant, package, term, period start and a
per-submission request id makes a double click safe: the second attempt returns
"already recorded" instead of creating a parallel subscription.

## Tenant-specific entitlement exception

Some businesses legitimately hold more locations than their package allows. The
exception is tenant-scoped and never edits the global package:

- `ZeliPlan.locationLimit` (Business = 3) is unchanged for every other tenant.
- `SubscriptionEntitlementOverride` stores `baseLimit`, `grantedLimit`, scope,
  reason, approver, `effectiveFrom` = subscription period start, `effectiveTo` =
  subscription period end.
- `packageLimitFor()` applies the exception only while the subscription is
  `active` and the override is `active` and inside its window. A limit can only
  be raised, never lowered, and never above 50.
- The lifecycle sweep marks expired exceptions `expired`; enforcement also
  re-checks `effectiveTo` on every request, so an expired exception stops
  applying even before the sweep runs.
- Nothing is deleted when the exception ends: locations, staff and records stay,
  and existing locations remain readable. Only creating a further location is
  blocked once the allowance is used up.

## Release steps (migration first)

**Invariant: the PostgreSQL migration must be successfully applied before the
new code begins serving production traffic.** The new build reads
`ZeliSubscription.paymentSource`; on a database without the column the platform
billing page, the tenant billing page and the payment views can fail. The build
itself never migrates, so the order below is mandatory.

1. **Gate.** Confirm the exact reviewed head is green on every required check,
   that a recent restorable production backup exists, and that the production
   migration state is known with no unexpected pending migration.
2. **Migrate first, on the old build.** Apply the schema change to production
   while the previous build is still serving, using the production `DIRECT_URL`
   from the Render dashboard:

   ```
   npx prisma migrate deploy --config prisma.pg.config.ts
   ```

3. **Verify before merging anything.**

   ```
   npx prisma migrate status --config prisma.pg.config.ts
   ```

   `20270113_manual_subscription_payments` must be listed as applied. Confirm the
   new column, both tables, their indexes and foreign keys, and that existing
   subscription/payment rows are unchanged.
4. **Merge last.** Merge the reviewed PR to `main`; Render autoDeploy then builds
   and activates the new code. A deploy must never be the step that applies the
   schema.
5. **Smoke test** the live application: Platform console → Billing renders, the
   manual payment form opens, and a tenant page still shows its package card.

The migration directory is future-dated by design: `20270113_...` sorts after
`20270112_platform_password_recovery`, which is the ordering the release
depends on. Do not rename it, before or after it is applied.

The migration is additive only: one column with a default plus two new tables and
their indexes/foreign keys. No existing row is updated or removed, so a rollback
is a code rollback; the extra column and tables are inert for older builds.

## Verification queries (read-only)

```sql
-- Manual payments recorded, newest first
SELECT "recordedAt", "confirmationBasis", "paymentDateUnknown",
       "referenceUnavailable", "confirmedByEmail", "periodStart", "periodEnd"
FROM "ManualSubscriptionPayment" ORDER BY "recordedAt" DESC LIMIT 20;

-- Active tenant exceptions
SELECT "tenantId", feature, "baseLimit", "grantedLimit", "effectiveTo", status
FROM "SubscriptionEntitlementOverride" WHERE status = 'active';
```

## Tests

`tests/manual-subscription-activation.test.ts` covers period arithmetic (calendar
year, leap day), unknown date/reference preservation, duplicate and overlap
refusal, six-location allowance with the seventh blocked, other tenants keeping
the published limit, exception expiry, pending-payment cancellation, and platform
reporting treating the payment as manual cash rather than a provider timestamp.
