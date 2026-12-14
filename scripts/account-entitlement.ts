/**
 * Operator tool: explain why an account can or cannot use package-gated
 * features, and manage the account-scoped test entitlement.
 *
 *   npx tsx scripts/account-entitlement.ts diagnose --email=owner@example.com
 *   npx tsx scripts/account-entitlement.ts grant --email=owner@example.com \
 *       --by=owner@example.com --days=30 --reason="Owner acceptance testing"
 *   npx tsx scripts/account-entitlement.ts revoke --email=owner@example.com \
 *       --by=owner@example.com --reason="Testing finished"
 *
 * Run it against the environment you mean to inspect: it reads DATABASE_URL and
 * never connects anywhere else. It prints no password hash, token, secret or
 * payment detail — only the state that decides access.
 */

import { createPrismaClient } from "../src/lib/prisma-client";
import {
  activeAccountEntitlement,
  grantAccountEntitlement,
  revokeAccountEntitlement,
} from "../src/lib/billing/test-entitlements";
import { resolveActorSubscriptionAccess } from "../src/lib/billing/access";
import { packageLimitFor } from "../src/lib/pricing/limits";
import { isDemoTenantCode } from "../src/lib/billing/access";

const db = createPrismaClient();

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const found = process.argv.find((value) => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  const head = local.slice(0, 2);
  return `${head}${"*".repeat(Math.max(1, local.length - 2))}@${domain}`;
}

async function loadAccount(email: string) {
  return db.user.findFirst({
    where: { email: email.trim().toLowerCase() },
    select: {
      id: true,
      email: true,
      fullName: true,
      role: true,
      status: true,
      tenantId: true,
      locationId: true,
      tenant: { select: { id: true, name: true, code: true, status: true } },
    },
  });
}

async function diagnose(email: string) {
  const user = await loadAccount(email);
  if (!user) {
    console.log(`No account exists with that email in ${process.env.DATABASE_URL ?? "DATABASE_URL"}.`);
    return 1;
  }
  if (!user.tenantId || !user.tenant) {
    console.log("Account is not attached to a business workspace. It cannot reach any gated feature.");
    return 1;
  }

  const subscriptions = await db.zeliSubscription.findMany({
    where: { tenantId: user.tenantId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      periodStart: true,
      periodEnd: true,
      graceEndsAt: true,
      plan: { select: { name: true, locationLimit: true, staffLimit: true } },
    },
  });
  const entitlement = await activeAccountEntitlement(user.id, user.tenantId);
  const access = await resolveActorSubscriptionAccess(user.tenantId, user.id);
  const locations = await packageLimitFor(user.tenantId, "locations", { userId: user.id });

  console.log("Account");
  console.log(`  email        ${maskEmail(user.email)}`);
  console.log(`  role         ${user.role}`);
  console.log(`  status       ${user.status}`);
  console.log(`  location     ${user.locationId ? "assigned" : "none"}`);
  console.log("Workspace");
  console.log(`  code         ${user.tenant.code}`);
  console.log(`  status       ${user.tenant.status}`);
  console.log(`  demo allow   ${isDemoTenantCode(user.tenant.code) ? "yes (MAACASH_DEMO_TENANT_CODES)" : "no"}`);
  console.log("Subscriptions");
  if (subscriptions.length === 0) {
    console.log("  none — the package gate treats this as 'choose a package'");
  } else {
    for (const subscription of subscriptions) {
      console.log(
        `  ${subscription.status} · ${subscription.plan?.name ?? "no plan"} · period ends ${
          subscription.periodEnd?.toISOString().slice(0, 10) ?? "n/a"
        }`
      );
    }
  }
  console.log("Account test entitlement");
  console.log(
    entitlement
      ? `  active · ${
          entitlement.effectiveTo
            ? `expires ${entitlement.effectiveTo.toISOString().slice(0, 10)}`
            : "permanent until revoked"
        } · ${entitlement.scope} · granted by ${entitlement.grantedByEmail}`
      : "  none"
  );
  console.log("Decision");
  console.log(`  reason       ${access.reason}`);
  console.log(`  operable     ${access.operable ? "yes" : "no"}`);
  console.log(`  headline     ${access.headline}`);
  console.log("Location allowance");
  console.log(`  allowed      ${locations.limit === null ? "unlimited" : locations.limit}`);
  console.log(`  in use       ${locations.current}`);
  console.log(`  suspended    ${locations.suspended ? "yes" : "no"}`);

  if (!access.operable) {
    console.log("");
    console.log("Why this is blocked:");
    console.log(
      access.reason === "pending_payment" || access.reason === "expired"
        ? "  The workspace has no live package. Ordinary businesses must buy one; an owner-designated"
        : "  The workspace's package state is not usable."
    );
    console.log(
      "  demonstration workspace can be exempted by tenant code, and a single authorised account can"
    );
    console.log("  be granted a time-bound test entitlement with `grant`.");
  }
  return access.operable ? 0 : 2;
}

async function grant(email: string) {
  const by = arg("by") ?? "";
  const days = Number(arg("days") ?? "30");
  const reason = arg("reason") ?? "";
  const user = await loadAccount(email);
  if (!user) {
    console.log("No account exists with that email.");
    return 1;
  }
  const result = await grantAccountEntitlement({
    userId: user.id,
    reason,
    grantedByEmail: by,
    days,
  });
  if (!result.ok) {
    console.log(`Refused: ${result.error}`);
    return 1;
  }
  console.log(
    `Granted ${result.entitlement!.scope} to ${maskEmail(user.email)}${
      result.entitlement!.effectiveTo
        ? ` until ${result.entitlement!.effectiveTo.toISOString().slice(0, 10)}`
        : " permanently (revocable by a platform superadmin)"
    }.`
  );
  console.log("No subscription or payment record was created or changed.");
  return 0;
}

async function revoke(email: string) {
  const user = await loadAccount(email);
  if (!user) {
    console.log("No account exists with that email.");
    return 1;
  }
  const entitlement = await activeAccountEntitlement(user.id, user.tenantId!);
  if (!entitlement) {
    console.log("That account has no active entitlement.");
    return 1;
  }
  await revokeAccountEntitlement({
    entitlementId: entitlement.id,
    revokedByEmail: arg("by") ?? "operator",
    reason: arg("reason") ?? "Revoked by operator.",
  });
  console.log(`Revoked the entitlement for ${maskEmail(user.email)}.`);
  return 0;
}

async function main() {
  const [command] = process.argv.slice(2).filter((value) => !value.startsWith("--"));
  const email = arg("email");
  if (!command || !email) {
    console.log("Usage: tsx scripts/account-entitlement.ts <diagnose|grant|revoke> --email=...");
    process.exitCode = 1;
    return;
  }
  const code =
    command === "diagnose"
      ? await diagnose(email)
      : command === "grant"
        ? await grant(email)
        : command === "revoke"
          ? await revoke(email)
          : 1;
  process.exitCode = code;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Unexpected failure.");
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
