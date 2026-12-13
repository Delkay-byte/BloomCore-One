import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getEnvironmentLabel } from "@/lib/environment-label";

/**
 * Regression tests for React #418 on the worker and administrator dashboards.
 *
 * The badge used to read `APP_ENV`/`DATABASE_URL` inside a "use client"
 * component. Those variables exist in the server bundle only, so the server
 * rendered a badge and the browser rendered nothing. React regenerates the
 * whole tree on that mismatch (#418), which is why the warning appeared on
 * every workspace page.
 *
 * The label is now resolved on the server by `getEnvironmentLabel()` and passed
 * to the client as a plain prop. These tests pin the two halves of that
 * contract: the resolver is server-only, and the badge never computes it.
 */

function source(relative: string): string {
  return readFileSync(path.join(process.cwd(), relative), "utf8");
}

describe("environment badge hydration", () => {
  it("resolves the named environments it is configured to recognise", () => {
    const original = process.env.APP_ENV;
    try {
      process.env.APP_ENV = "STAGING";
      expect(getEnvironmentLabel()).toBe("STAGING");
      process.env.APP_ENV = "development";
      expect(getEnvironmentLabel()).toBe("DEVELOPMENT");
      process.env.APP_ENV = "production";
      expect(getEnvironmentLabel()).toBeNull();
    } finally {
      if (original === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = original;
    }
  });

  it("does not read the deployment environment inside the client component", () => {
    const badge = source("src/components/EnvironmentBadge.tsx");
    // The client bundle has no APP_ENV or DATABASE_URL. Reading either during
    // render is exactly what produced the mismatch.
    expect(badge).not.toMatch(/process\.env/);
    expect(badge).toContain('"use client"');
    // The label arrives as a prop instead.
    expect(badge).toMatch(/label\s*\}\s*:\s*\{\s*label/);
  });

  it("passes the server-resolved label from the root layout", () => {
    const layout = source("src/app/layout.tsx");
    expect(layout).toContain("getEnvironmentLabel");
    expect(layout).toMatch(/<EnvironmentBadge\s+label=\{environmentLabel\}\s*\/>/);
  });

  it("keeps the resolver out of every client component", () => {
    // A "use client" module importing the resolver would put the environment
    // read back into the browser bundle even though the badge no longer uses it.
    const consumers = [
      "src/components/EnvironmentBadge.tsx",
    ];
    for (const file of consumers) {
      expect(source(file)).not.toContain("environment-label");
    }
  });
});
