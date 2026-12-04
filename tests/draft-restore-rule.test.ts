import { describe, expect, it } from "vitest";
import { shouldApplyLocalDraft } from "@/lib/draft-restore";

describe("shouldApplyLocalDraft", () => {
  it("does not let a local draft replace a server record saved at the same instant", () => {
    expect(shouldApplyLocalDraft("2026-12-03T10:00:00.000Z", "2026-12-03T10:00:00.000Z")).toBe(false);
  });

  it("does not let an older local draft replace a newer server record", () => {
    expect(shouldApplyLocalDraft("2026-12-03T10:00:00.000Z", "2026-12-02T10:00:00.000Z")).toBe(false);
  });

  it("applies a strictly newer local draft when no server record exists", () => {
    expect(shouldApplyLocalDraft(null, "2026-12-03T10:00:00.000Z")).toBe(true);
  });

  it("does not apply a local draft when neither timestamp is usable", () => {
    expect(shouldApplyLocalDraft(null, null)).toBe(false);
  });
});
