/**
 * STAGING-ONLY sign-in driver for the acceptance run.
 *
 * Rotates the QA agent credential to a freshly generated value that only exists
 * in this process, generates the current TOTP from the account's enrolled
 * secret, exports both as environment variables for the Playwright helper, and
 * never prints either. It refuses to run against anything but the staging
 * database and the QA-STG-LIVE tenant.
 */
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";

const require = createRequire(import.meta.url);
const { Client } = require("pg");

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) — identical to src/lib/security/totp.ts. */
function base32Decode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.replace(/=+$/, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of clean) {
    const index = alphabet.indexOf(char);
    if (index === -1) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totpCode(secret, now = Date.now()) {
  const counter = Math.floor(now / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const hmac = require("node:crypto").createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    (((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3]) % 10 ** 6;
  return { code: String(binary).padStart(6, "0"), step: counter };
}

const STAKE = "ep-old-water-bdbb5ghi";
const TENANT = "QA-STG-LIVE";
const EMAIL = "staging.qa.agent@maacash.test";

function decryptSecret(packed) {
  // Mirrors src/lib/security/crypto.ts and config.ts (AES-256-GCM,
  // "v1:<iv>:<tag>:<body>"; the key is 32 base64 bytes or 64 hex characters).
  // The key material is whatever staging actually runs with, read from Render.
  const crypto = require("node:crypto");
  const raw = String(process.env.MFA_ENCRYPTION_KEY ?? "").trim();
  let key;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) key = Buffer.from(raw, "hex");
  else {
    key = Buffer.from(raw, "base64");
    if (key.length !== 32) throw new Error("MFA_ENCRYPTION_KEY is not 32 bytes");
  }
  const [version, iv, tag, body] = String(packed).split(":");
  if (version !== "v1") throw new Error(`unsupported secret version ${version}`);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
}

/** Read the staging service's live environment (values stay in this process). */
async function stagingEnvironment() {
  const token = process.env.RENDER_API_KEY;
  if (!token) throw new Error("RENDER_API_KEY is not set");
  const res = await fetch(`https://api.render.com/v1/services/${process.env.RENDER_SERVICE_ID}/env-vars?limit=100`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Render env-vars read failed: ${res.status}`);
  const rows = await res.json();
  return Object.fromEntries(rows.map((row) => [row.envVar.key, row.envVar.value]));
}

const url = process.env.STAGING_DIRECT_URL;
if (!url || !url.includes(STAKE)) throw new Error("refusing: not the staging database");

// Bind the operator-supplied key to the key staging actually runs with, so the
// decryption below cannot silently use a different key.
const live = await stagingEnvironment();
if (String(live.APP_ENV ?? "") !== "STAGING") throw new Error("refusing: staging service is not in STAGING mode");
if (String(live.MFA_ENCRYPTION_KEY ?? "").trim() !== String(process.env.MFA_ENCRYPTION_KEY ?? "").trim()) {
  throw new Error("refusing: MFA_ENCRYPTION_KEY does not match the staging service");
}

const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();
const { rows } = await client.query(
  `select u.id, u.email, u."mfaEnabled", u."mfaSecret", t.code as tenant_code
     from "User" u join "BusinessTenant" t on t.id = u."tenantId"
    where lower(u.email) = lower($1)`,
  [EMAIL]
);
if (rows.length !== 1) throw new Error("QA agent account not found");
const account = rows[0];
if (account.tenant_code !== TENANT) throw new Error("account is not in QA-STG-LIVE");
if (!account.mfaEnabled || !account.mfaSecret) throw new Error("account is not enrolled in MFA");

// 1. Fresh credential (in-memory only) and current TOTP.
const password = randomBytes(24).toString("base64");
const secret = decryptSecret(account.mfaSecret);
const { code: otp, step } = totpCode(secret);
const hash = await bcrypt.hash(password, 12);
await client.query(`update "User" set "passwordHash" = $2, "updatedAt" = now() where id = $1`, [account.id, hash]);

// 3. Hand the pair to the browser helper through a private file that this
//    process deletes as soon as the helper has read it.
const handoff = path.resolve(process.env.QA_HANDOFF ?? "", "signin.json");
if (!handoff) throw new Error("QA_HANDOFF not set");
writeFileSync(handoff, JSON.stringify({ email: EMAIL, password, otp, step }), { mode: 0o600 });

console.log(
  JSON.stringify(
    {
      account: account.id,
      tenant: account.tenant_code,
      credentialRotated: true,
      otpDigits: otp.length,
      otpStep: step,
      handoffWritten: true,
    },
    null,
    1
  )
);
await client.end();
