import { createHash } from "crypto";

/**
 * Deterministic operation fingerprints.
 *
 * A maker-checker approval must be bound to the exact operation that was
 * approved. The fingerprint is a SHA-256 over a canonical serialisation, so a
 * changed amount, account, branch or policy version produces a different hash
 * even when the caller replays the same approval id.
 *
 * Canonical means: object keys sorted, `undefined` omitted, `null` preserved,
 * Dates as ISO-8601, numbers as their decimal string. Two logically identical
 * payloads therefore always hash identically regardless of construction order.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "null";
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const type = typeof value;
  if (type === "string") return JSON.stringify(value);
  if (type === "number") {
    const numeric = value as number;
    if (!Number.isFinite(numeric)) return "null";
    return JSON.stringify(numeric);
  }
  if (type === "boolean") return value ? "true" : "false";
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const parts: string[] = [];
  for (const key of keys) {
    if (record[key] === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  }
  return `{${parts.join(",")}}`;
}

export function operationFingerprint(
  operation: string,
  payload: Record<string, unknown>
): string {
  return createHash("sha256").update(`${operation}\n${canonicalJson(payload)}`).digest("hex");
}

export function toPesewaStrict(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const pesewa = Math.round(value * 100);
  if (!Number.isSafeInteger(pesewa)) return null;
  return pesewa;
}
