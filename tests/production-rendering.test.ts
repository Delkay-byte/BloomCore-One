import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function exists(relative: string): boolean {
  return existsSync(path.join(process.cwd(), relative));
}

function source(relative: string): string {
  return readFileSync(path.join(process.cwd(), relative), "utf8");
}

describe("production rendering regressions", () => {
  it("keeps route loading shells off static pages but present on dynamic workspaces", () => {
    // A root or group loading.tsx around a STATIC client page used to render
    // as a static skeleton with the real content hidden forever. Those paths
    // stay forbidden. The five workspace/portal groups are all dynamic
    // server-rendered routes (ƒ in `npm run build`), where Next streams the
    // skeleton with the real content, so their skeletons are safe and required
    // by the accessibility standard.
    expect(exists("src/app/loading.tsx")).toBe(false);
    expect(exists("src/app/susu/admin/loading.tsx")).toBe(false);
    expect(exists("src/app/settings/loading.tsx")).toBe(false);
    for (const shell of [
      "src/app/admin/(workspace)/loading.tsx",
      "src/app/collector/(workspace)/loading.tsx",
      "src/app/customer/(portal)/loading.tsx",
      "src/app/worker/(workspace)/loading.tsx",
      "src/app/platform/(console)/loading.tsx",
    ]) {
      expect(exists(shell)).toBe(true);
    }
  });

  it("keeps the dynamic customer detail loading skeleton", () => {
    expect(exists("src/app/susu/admin/customers/[id]/loading.tsx")).toBe(true);
  });

  it("wraps useSearchParams in a Suspense boundary on the customer login redirect", () => {
    const page = source("src/app/customer/login/page.tsx");
    expect(page).toContain("Suspense");
    expect(page).toContain("CustomerLoginRedirect");
  });
});
