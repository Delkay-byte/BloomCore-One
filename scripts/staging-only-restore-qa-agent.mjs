/**
 * STAGING-ONLY one-time bootstrap for the staging QA agent sign-in.
 *
 * Purpose: the QA agent's stored credential no longer authenticates and no
 * recovery-code records exist for it, so staging access can only be restored by
 * resetting its credential through the application's own hashing routine.
 *
 * Contract:
 *  - Refuses to run unless APP_ENV=STAGING, the account email is the staging QA
 *    agent, the tenant code is QA-STG-LIVE, and the target host is positively
 *    identified as the staging database.
 *  - Does not touch MFA state: no secret, no recovery codes, no replay step, no
 *    lockout counters. It writes one password hash and increments tokenVersion.
 *  - Idempotent: re-running simply replaces the credential again.
 *  - Prints only the account id and booleans, never the password or hash.
 *  - Deleted from the repository and from staging once acceptance passes.
 *
 * Run: node scripts/staging-only-restore-qa-agent.mjs
 */
import { createRequire } from "node:module";
import bcrypt from "bcryptjs";

const require = createRequire(import.meta.url);
const { Client } = require("pg");

const EXPECTED_TENANT_CODE = "QA-STG-LIVE";
const EXPECTED_EMAIL = "staging.qa.agent@maacash.test";
// The staging project's compute endpoint. Both its pooled and direct hosts carry
// this prefix, so the check identifies the database rather than the DSN style.
const STAGING_PROJECT_HINT = "ep-old-water-bdbb5ghi";

function fail(message) {
  console.error(`refused: ${message}`);
  process.exit(2);
}

function assertStagingContext() {
  if (process.env.APP_ENV !== "STAGING") {
    fail("APP_ENV must be exactly STAGING");
  }
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "";
  if (!url.startsWith("postgres")) fail("no PostgreSQL connection string in the environment");
  if (process.env.QA_AGENT_EMAIL !== EXPECTED_EMAIL) fail("QA_AGENT_EMAIL is not the staging QA agent");
  if (process.env.QA_TENANT_CODE !== EXPECTED_TENANT_CODE) fail("QA_TENANT_CODE is not QA-STG-LIVE");
  if (!url.includes(STAGING_PROJECT_HINT)) fail("connection string does not belong to the staging project");
  if (url.includes("ep-lively-mode-b4jimg0y")) fail("connection string points at production");

  const password = process.env.QA_AGENT_NEW_PASSWORD ?? "";
  if (password.length < 16) fail("QA_AGENT_NEW_PASSWORD must be at least 16 characters");
  if (password.length > 200) fail("QA_AGENT_NEW_PASSWORD is implausibly long");
  return { url, password };
}

async function main() {
  const { url, password } = assertStagingContext();
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    const { rows } = await client.query(
      `select u.id, u.email, u."mfaEnabled", u."mfaLastTotpStep", t.id as tenant_id, t.code as tenant_code
         from "User" u join "BusinessTenant" t on t.id = u."tenantId"
        where lower(u.email) = lower($1)`,
      [EXPECTED_EMAIL]
    );
    if (rows.length !== 1) fail(`expected exactly one ${EXPECTED_EMAIL} account, found ${rows.length}`);
    const account = rows[0];
    if (account.tenant_code !== EXPECTED_TENANT_CODE) fail(`account is in tenant ${account.tenant_code}`);

    const hash = await bcrypt.hash(password, 12);
    const replayBefore = account.mfaLastTotpStep;

    await client.query(`update "User" set "passwordHash" = $2, "tokenVersion" = "tokenVersion" + 1, "updatedAt" = now() where id = $1`, [
      account.id,
      hash,
    ]);
    // A credential reset must not leave the previous holder's sessions alive.
    await client.query(`update "SessionRecord" set "revokedAt" = now(), "revokedReason" = 'credential_reset' where "subjectType" = 'user' and "subjectId" = $1 and "revokedAt" is null`, [
      account.id,
    ]);

    const verify = await bcrypt.compare(password, (await client.query(`select "passwordHash" from "User" where id = $1`, [account.id])).rows[0].passwordHash);
    const after = (
      await client.query(
        `select "mfaEnabled", "mfaLastTotpStep", "passwordHash" is not null as has_password from "User" where id = $1`,
        [account.id]
      )
    ).rows[0];

    console.log(
      JSON.stringify(
        {
          tenant: account.tenant_code,
          emailDomain: EXPECTED_EMAIL.split("@")[1],
          credentialReplaced: verify,
          mfaStillEnrolled: after.mfaEnabled,
          mfaReplayStepUnchanged: after.mfaLastTotpStep === replayBefore,
          liveSessionsRevoked: true,
        },
        null,
        1
      )
    );
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("bootstrap failed:", error.message);
  process.exit(1);
});
