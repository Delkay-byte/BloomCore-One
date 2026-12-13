# MaaCash 14-day workspace trial

**Branch:** `feat/maacash-14-day-free-trial`
**Base:** `feat/maacash-permanent-owner-entitlement` (stacked on #90, which is stacked on #89)
**Status:** open for owner review; not merged or deployed to production.

## Scope

The trial is a separate billing lifecycle for a genuinely new business. It is
not a `ZeliSubscription`, not an `AccountEntitlement` and not a payment. It
creates no invoice and no fabricated payment confirmation.

## Lifecycle

- One ordinary trial per tenant, enforced by `UNIQUE (tenantId, standardKey)`
  with `standardKey = 'standard'`. Privileged additional trials leave it NULL.
- Activation is explicit from Billing, by an active, email-verified business
  administrator of an operating workspace.
- The server records `startedAt` and `expiresAt = startedAt + 14 x 24 hours`.
  The browser sends only a package code.
- A tenant with any subscription history is not eligible for the ordinary
  trial. Existing paid subscriptions are never changed.
- The selected published, non-add-on package supplies its normal location,
  staff and Zeli allowance. Zeli is granted for the trial term only when no
  existing entitlement is present.
- A verified base-package payment converts the trial in the same transaction
  as subscription activation. Pending or failed payments do not convert it.
- At expiry the trial is marked expired, Zeli trial access is suspended if it is
  still the source, and paid operations are denied by the central access
  resolver even before the scheduler marks the row. Records remain readable.
- A converted or cancelled trial suppresses all future reminders.

## Reminders

Server-side sweep, protected by `SystemJobLease` and run from
`instrumentation-node.ts` every ten minutes:

- 3 days before expiry
- 1 day before expiry
- at expiry

Each delivery is one `WorkspaceTrialReminder` row keyed by
`(trial, event, recipient, channel)`. In-app notifications use the existing
`TenantNotification` dedupe key. Email uses the existing Resend integration and
retries with backoff. Recipients are the primary administrator plus active,
email-verified company-wide administrators; agents and collectors are excluded.
Business dates are displayed in `Africa/Accra` and stored as UTC.

## Operational notes

- Ordinary trial UI: Billing & Plan.
- Privileged additional trial: platform-superadmin server action
  `grantExceptionalTrialAction`, bounded to 1-30 days and audited in
  `PlatformAuditLog`. No tenant can call it.
- Production rollout requires the migration and application deploy to be
  approved separately. Nothing here was deployed to production.

## Verification

See the PR description for the unit, PostgreSQL constraint, migration-backup and
browser evidence recorded for this branch.
