/**
 * The single sanctioned way to remove audit rows.
 *
 * Financial audit history is append-only, enforced by database triggers on
 * PostgreSQL (see `prisma/migrations/20270115_enterprise_financial_controls`).
 * Application code, a compromised application role and an accidental operator
 * command all fail to update or delete a row.
 *
 * Retention is the only escape hatch, and it must be requested per transaction.
 * `SET LOCAL` is scoped to the enclosing transaction, so the permission can
 * never leak into the next request that reuses a pooled connection.
 *
 * Only call this from a maintenance job or test teardown. No request path may
 * import it.
 */

/** Transaction-scoped GUC that the append-only triggers look for. */
export const AUDIT_PURGE_GUARD = "maacash.audit_retention_purge";

interface RawExecutor {
  $executeRawUnsafe: (query: string) => Promise<unknown>;
}

/**
 * Open the retention window on the current transaction.
 *
 * On SQLite there is no such setting and no trigger, so the failed statement is
 * expected and ignored.
 */
export async function openAuditRetentionWindow(tx: RawExecutor): Promise<void> {
  try {
    await tx.$executeRawUnsafe(
      `SET LOCAL ${AUDIT_PURGE_GUARD} = 'on'`
    );
  } catch {
    // SQLite: the guard does not exist and does not need to.
  }
}
