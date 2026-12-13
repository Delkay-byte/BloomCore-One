/**
 * The deployment label shown by the environment badge.
 *
 * This must run only on the server. It reads `APP_ENV`, `NODE_ENV` and
 * `DATABASE_URL`, and only `NEXT_PUBLIC_*` values exist in the browser bundle.
 * Calling it from a client component's render body produced one element tree on
 * the server ("STAGING") and a different one in the browser (nothing), which is
 * a structural hydration mismatch (React #418). The root layout now resolves
 * the label once and passes it down as a plain prop.
 */
export function getEnvironmentLabel(): string | null {
  // Explicit APP_ENV takes priority (set in hosting environment).
  const appEnv = process.env.APP_ENV;
  if (appEnv) {
    // Only show recognized values; "production" means no badge.
    const known = ["DEVELOPMENT", "STAGING", "PILOT", "TEST"];
    if (known.includes(appEnv.toUpperCase())) return appEnv.toUpperCase();
    if (appEnv === "production") return null;
  }

  // Fall back to NODE_ENV + DATABASE_URL detection.
  const env = process.env.NODE_ENV;
  if (env === "production") {
    // In production, check DATABASE_URL to determine if PILOT.
    const dbUrl = process.env.DATABASE_URL || "";
    if (dbUrl.includes("bik_pilot")) return "PILOT";
    // Production with no explicit APP_ENV and no pilot DB = no badge.
    return null;
  }
  if (env === "test") return "TEST";

  // Non-production: check DATABASE_URL for environment hints.
  const dbUrl = process.env.DATABASE_URL || "";
  if (dbUrl.includes("bik_pilot") || dbUrl.includes("5433")) return "PILOT";
  if (dbUrl.includes("bik_prestige") && dbUrl.includes("postgresql")) return "STAGING";
  return "DEVELOPMENT";
}
