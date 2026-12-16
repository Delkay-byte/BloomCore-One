import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function source(relative: string): string {
  return readFileSync(path.join(process.cwd(), relative), "utf8");
}

function exists(relative: string): boolean {
  return existsSync(path.join(process.cwd(), relative));
}

describe("persistent mobile navigation", () => {
  it("keeps every authenticated worker page inside the shell route group", () => {
    for (const page of [
      "src/app/worker/(workspace)/dashboard/page.tsx",
      "src/app/worker/(workspace)/transactions/page.tsx",
      "src/app/worker/(workspace)/transactions/TransactionHistoryClient.tsx",
      "src/app/worker/(workspace)/daily/[id]/page.tsx",
      "src/app/worker/(workspace)/settings/page.tsx",
      "src/app/worker/(workspace)/transfers/page.tsx",
      "src/app/worker/(workspace)/shifts/page.tsx",
      "src/app/worker/(workspace)/privacy-notice/page.tsx",
    ]) {
      expect(exists(page), page).toBe(true);
    }
    expect(exists("src/app/worker/transactions/page.tsx")).toBe(false);
    expect(exists("src/app/worker/daily/[id]/page.tsx")).toBe(false);
  });

  it("mounts BottomNav once in each role shell, not in individual pages", () => {
    const shells = [
      "src/app/worker/(workspace)/WorkerShell.tsx",
      "src/app/collector/(workspace)/CollectorShell.tsx",
      "src/components/AppShell.tsx",
      "src/app/platform/PlatformShell.tsx",
      "src/app/customer/(portal)/CustomerShell.tsx",
    ];
    for (const shell of shells) {
      const content = source(shell);
      expect(content, shell).toContain("<BottomNav");
      expect(content.match(/<BottomNav/g)?.length, shell).toBe(1);
    }
    const history = source("src/app/worker/(workspace)/transactions/TransactionHistoryClient.tsx");
    expect(history).not.toContain("<BottomNav");
  });

  it("keeps the worker layout responsible for the shell", () => {
    const layout = source("src/app/worker/(workspace)/layout.tsx");
    expect(layout).toContain("<WorkerShell");
    expect(layout).toContain("requireTenantWorker");
  });

  it("wraps shared destinations in a role-aware shell", () => {
    const zeli = source("src/app/zeli/layout.tsx");
    const support = source("src/app/susu/support/layout.tsx");
    expect(zeli).toContain("<RoleAwareShell");
    expect(support).toContain("<RoleAwareShell");
    const roleAware = source("src/components/nav/RoleAwareShell.tsx");
    for (const shell of ["<PlatformShell", "<AdminWorkspaceShell", "<WorkerShell", "<CollectorShell", "<CustomerShell"]) {
      expect(roleAware).toContain(shell);
    }
  });

  it("provides one accessible shared Back control", () => {
    const back = source("src/components/nav/BackLink.tsx");
    expect(back).toContain("min-h-[52px]");
    expect(back).toContain("<ArrowLeft");
    expect(back).toContain("label = \"Back\"");
    expect(back).toContain("router.back()");
    expect(back).toContain('href={href}');
    expect(back).toContain("aria-hidden");
    for (const shell of [
      "src/app/worker/(workspace)/WorkerShell.tsx",
      "src/app/collector/(workspace)/CollectorShell.tsx",
      "src/components/AppShell.tsx",
      "src/app/platform/PlatformShell.tsx",
      "src/app/customer/(portal)/CustomerShell.tsx",
    ]) {
      expect(source(shell)).toContain("<BackLink");
    }
  });

  it("uses Back to close worker transaction details and return to History", () => {
    const history = source("src/app/worker/(workspace)/transactions/TransactionHistoryClient.tsx");
    expect(history).toContain('href="/worker/transactions"');
    expect(history).toContain("onBack={() => setOpenId(null)}");
  });

  it("keeps safe-area padding and does not duplicate bottom bars", () => {
    const styles = source("src/app/globals.css");
    expect(styles).toContain("env(safe-area-inset-bottom");
    expect(styles).toContain(".app-has-bottom-nav");
    expect(styles).toContain("min-height: 56px");
    const layout = source("src/app/worker/(workspace)/layout.tsx");
    expect(layout.match(/<WorkerShell/g)?.length).toBe(1);
  });
});
