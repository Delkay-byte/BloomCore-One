/**
 * The single sanctioned way to remove audit rows.
 *
 * Financial audit history is append-only, enforced by database triggers on
 * PostgreSQL (see `prisma/migrations/20270115_enterprise_financial_controls`
 * and `prisma/migrations/20270116_audit_retention_authority`).
 *
 * Authority is **membership of the `maacash_audit_maintenance` role**, not a
 * session setting. An earlier build trusted
 * `SET LOCAL maacash.audit_retention_purge = 'on'`; PostgreSQL lets any role
 * create a custom two-part setting, so that was not an authorisation boundary
 * and the application role could open its own window. The triggers now ask the
 * database whether the current role is a member of the maintenance role.
 *
 * Retention also has to be attributable: `purgeAuditLogs` calls the database
 * routine that deletes and writes its `AuditRetentionRun` row in one
 * transaction, so a purge can never happen without a record of who asked, the
 * cutoff and how many rows went.
 *
 * Only call this from a maintenance job or test teardown. No request path may
 * import it.
 */

import { createHash } from "node:crypto";

/** The database role whose members may purge audit history. */
export const AUDIT_MAINTENANCE_ROLE = "maacash_audit_maintenance";

/**
 * The old transaction-local setting. It is retained as a constant so the
 * regression test can prove it grants nothing, and so any operator script that
 * still sets it fails loudly rather than silently working.
 *
 * @deprecated Setting this has no effect. Use the maintenance role.
 */
export const AUDIT_PURGE_GUARD = "maacash.audit_retention_purge";

interface RawExecutor {
  $executeRawUnsafe: (query: string, ...params: unknown[]) => Promise<unknown>;
  $queryRawUnsafe: <T = unknown>(query: string, ...params: unknown[]) => Promise<T>;
}

function isSqliteMissingFunction(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("no such function") ||
    message.includes("no such column: current_user") ||
    message.includes("near \"pg_has_role\"") ||
    message.includes("syntax error")
  );
}

/**
 * Assert that this connection may open a retention window.
 *
 * On PostgreSQL the check is `pg_has_role`, so an application role that is not
 * a member of the maintenance role is refused here as well as inside the
 * trigger. On SQLite there is no trigger and no role, so the check is a no-op.
 */
export async function openAuditRetentionWindow(tx: RawExecutor): Promise<void> {
  try {
    const rows = await tx.$queryRawUnsafe<Array<{ allowed: boolean }>>(
      "SELECT pg_has_role(current_user, $1, 'member') AS allowed",
      AUDIT_MAINTENANCE_ROLE
    );
    if (!rows[0]?.allowed) {
      throw new Error(
        `audit retention requires membership of the ${AUDIT_MAINTENANCE_ROLE} role`
      );
    }
  } catch (error) {
    if (isSqliteMissingFunction(error)) return;
    throw error;
  }
}

export interface AuditPurgeRequest {
  /** Rows strictly older than this are removed. */
  cutoff: Date;
  /** Operator or job identity written to the run record. */
  requestedBy: string;
}

/**
 * Remove audit rows before `cutoff` through the database routine.
 *
 * Returns the number of rows removed. The routine refuses a non-member, a
 * missing cutoff and an unnamed operator.
 */
export async function purgeAuditLogs(
  tx: RawExecutor,
  request: AuditPurgeRequest
): Promise<number> {
  const rows = await tx.$queryRawUnsafe<Array<{ removed: number | bigint | string }>>(
    "SELECT maacash_purge_audit_logs($1::timestamp(3), $2::text) AS removed",
    request.cutoff,
    request.requestedBy
  );
  return Number(rows[0]?.removed ?? 0);
}

/**
 * A stable, non-reversible label for a batch of audit rows, used by evidence
 * exports so a report can name the history it was built from without copying
 * it.
 */
export function auditBatchLabel(ids: readonly string[]): string {
  const hash = createHash("sha256");
  for (const id of [...ids].sort()) hash.update(id).update("\n");
  return hash.digest("hex").slice(0, 16);
}
