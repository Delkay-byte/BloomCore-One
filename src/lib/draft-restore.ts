/**
 * Rule for applying a browser-local draft to a record loaded from the server.
 *
 * The database is the durable source of truth. A local draft is unfinished work
 * on one device, not a second copy of a saved record. It may refill the form
 * only when there is no server record, or when it was written strictly after
 * the server record. Equal timestamps are treated as a conflict: two writes in
 * the same millisecond cannot be ordered, so the saved server value wins.
 */

function validTime(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

export function shouldApplyLocalDraft(
  serverUpdatedAt: string | Date | null | undefined,
  draftUpdatedAt: string | Date | null | undefined
): boolean {
  const serverTime = validTime(serverUpdatedAt);
  const draftTime = validTime(draftUpdatedAt);
  if (draftTime === null) return false;
  if (serverTime === null) return true;
  return draftTime > serverTime;
}
