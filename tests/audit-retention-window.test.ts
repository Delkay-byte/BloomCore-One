/**
 * Phase 1 C8 — the only sanctioned way to delete audit rows.
 *
 * PostgreSQL refuses the delete unless the transaction has opened the
 * retention window (see `tests/pg-audit-append-only.test.ts`). This test keeps
 * the application side honest: every place that deletes audit rows must open
 * the window first, and no new unguarded delete may appear.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AUDIT_PURGE_GUARD, openAuditRetentionWindow } from "@/lib/audit-retention";
import { db } from "@/lib/db";

const ROOT = process.cwd();

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /.(ts|tsx|mjs)$/.test(name) ? [full] : [];
  });
}

const AUDIT_DELETE = /(auditLog|platformAuditLog).deleteMany\(/;
const files = [...walk(path.join(ROOT, "src")), ...walk(path.join(ROOT, "scripts"))];

describe("audit retention window", () => {
  it("names the PostgreSQL gate the triggers check", () => {
    expect(AUDIT_PURGE_GUARD).toBe("maacash.audit_retention_purge");
  });

  it("is a no-op on the SQLite test database", async () => {
    await expect(
      db.$transaction(async (tx) => {
        // SQLite has no GUC and no trigger, so opening the window is a quiet
        // no-op rather than an error.
        await expect(openAuditRetentionWindow(tx)).resolves.toBeUndefined();
        await tx.auditLog.deleteMany({ where: { id: "nonexistent" } });
      })
    ).resolves.toBeUndefined();
  });

  it("only deletes audit rows from code that opened the window first", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (!AUDIT_DELETE.test(source)) continue;
      // The retention helper itself is the implementation, not a caller.
      if (file.endsWith(path.join("src", "lib", "audit-retention.ts"))) continue;
      if (!source.includes("openAuditRetentionWindow")) offenders.push(path.relative(ROOT, file));
    }
    expect(offenders).toEqual([]);
  });

  it("guards the test-data cleanup script", () => {
    const cleanup = readFileSync(path.join(ROOT, "scripts/cleanup-test-data.ts"), "utf8");
    expect(cleanup).toContain("openAuditRetentionWindow");
    const windowAt = cleanup.indexOf("openAuditRetentionWindow(");
    const deleteAt = cleanup.search(AUDIT_DELETE);
    if (deleteAt !== -1) expect(windowAt).toBeLessThan(deleteAt);
  });
});
