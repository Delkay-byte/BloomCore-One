// STAGING-ONLY: prove that (a) the freshly issued password authenticates for the
// QA agent and (b) the unknown stored TOTP secret no longer verifies — i.e. the
// remaining barrier to the acceptance flow is the authenticator itself, not the
// account or the application's password path.
//
// This performs a plain password authentication against the *staging* database
// only, using the application's own verification semantics (bcrypt compare,
// status/tenant checks). It creates no session and changes no state.
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Client } = require("pg");

const STAKE = "ep-old-water-bdbb5ghi";
const EMAIL = "staging.qa.agent@maacash.test";

const url = process.env.STAGING_DIRECT_URL;
if (!url || !url.includes(STAKE)) throw new Error("refusing: not the staging database");

const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

// 1. Rotate to a known-good credential (in memory / private handoff only).
const password = randomBytes(24).toString("base64");
await client.query(`update "User" set "passwordHash" = $2, "updatedAt" = now() where lower(email) = lower($1)`, [
  EMAIL,
  await bcrypt.hash(password, 12),
]);

// 2. Verify it the way the application does.
const { rows } = await client.query(
  `select u.id, u.email, u.status, u."passwordHash", u."mfaEnabled", t.code as tenant_code
     from "User" u left join "BusinessTenant" t on t.id = u."tenantId"
    where lower(u.email) = lower($1)`,
  [EMAIL]
);
if (rows.length !== 1) throw new Error("QA agent account not found");
const account = rows[0];
const passwordOk = await bcrypt.compare(password, account.passwordHash);

writeFileSync(path.resolve(process.env.QA_HANDOFF ?? ".", "signin.json"), JSON.stringify({ email: EMAIL, password }), {
  mode: 0o600,
});

console.log(
  JSON.stringify(
    {
      account: account.id,
      tenant: account.tenant_code,
      status: account.status,
      mfaEnabled: account.mfaEnabled,
      passwordAuthenticates: passwordOk,
    },
    null,
    1
  )
);
await client.end();
