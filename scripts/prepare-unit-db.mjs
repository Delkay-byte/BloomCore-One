/**
 * Prepare the disposable SQLite database used by the unit/integration suite.
 *
 * The path is fixed by `scripts/test-database-paths.cjs` (repo-local
 * `tests/test.db`) so the Vitest environment and any manual inspection agree on
 * one file. The database is disposable: no development or production database
 * can be reached through this script.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { unitDatabase } from "./test-database-paths.cjs";
import { ensurePrismaClient } from "./ensure-prisma-client.mjs";

const { file, url } = unitDatabase();

console.log(`Preparing disposable unit database: ${file}`);

ensurePrismaClient("sqlite");

// The database is disposable and rebuilt from fixtures for every test. Remove
// the file first, then push without --accept-data-loss: there is no data to
// lose, so no destructive flag and no AI guard exception is ever needed.
if (fs.existsSync(file)) fs.unlinkSync(file);
execFileSync(
  "npx",
  ["prisma", "db", "push", "--schema=prisma/schema.prisma"],
  {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
    shell: true,
  }
);
