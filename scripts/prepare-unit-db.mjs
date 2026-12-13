/**
 * Prepare the disposable SQLite database used by the unit/integration suite.
 *
 * The path is fixed by `scripts/test-database-paths.cjs` (repo-local
 * `tests/test.db`) so the Vitest environment and any manual inspection agree on
 * one file. The database is disposable: no development or production database
 * can be reached through this script.
 */
import { execFileSync } from "node:child_process";
import Database from "better-sqlite3";
import { unitDatabase } from "./test-database-paths.cjs";
import { ensurePrismaClient } from "./ensure-prisma-client.mjs";

const { file, url } = unitDatabase();

console.log(`Preparing disposable unit database: ${file}`);

ensurePrismaClient("sqlite");

execFileSync("npx", ["prisma", "db", "push", "--schema=prisma/schema.prisma"], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: url },
  shell: true,
});

/**
 * Put the shared test database in WAL mode.
 *
 * Every test file writes to this one file. In the default `delete` journal mode
 * a writer takes an exclusive lock, and other connections must wait for it —
 * on this filesystem each commit also pays a full fsync (measured ~2.1 ms
 * versus ~0.02 ms in WAL). A 200-file run therefore produced occasional blocks
 * that lasted long enough to consume a test's whole 5000 ms budget, which Vitest
 * reported as a timeout even though the test logic was correct. WAL lets readers
 * and the writer proceed concurrently and makes each commit cheap.
 *
 * `journal_mode` is stored in the database header, so setting it once here
 * applies to every connection that opens the file afterwards, including CI.
 */
const journal = new Database(file);
const mode = journal.pragma("journal_mode = WAL");
journal.close();
console.log(`Unit database journal mode: ${mode[0]?.journal_mode ?? "unknown"}`);
