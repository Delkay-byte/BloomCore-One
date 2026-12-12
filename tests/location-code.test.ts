/**
 * Location code generation — pure rules.
 *
 * The code is an operational identifier people read aloud and copy by hand, so
 * the format and the excluded characters are part of the contract, not an
 * implementation detail.
 */

import { describe, expect, it } from "vitest";
import {
  LOCATION_CODE_ALPHABET,
  generateUniqueLocationCode,
  isLocationCode,
  isLocationCodeConflict,
  locationCodeCandidate,
} from "@/lib/location-code";

describe("location code format", () => {
  it("is LOC- followed by exactly six characters", () => {
    const code = locationCodeCandidate();
    expect(code).toMatch(/^LOC-[A-Z0-9]{6}$/);
    expect(code).toHaveLength(10);
    expect(isLocationCode(code)).toBe(true);
  });

  it("never generates the ambiguous characters 0, O, 1 or I", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const code = locationCodeCandidate();
      const suffix = code.slice(4);
      for (const character of suffix) seen.add(character);
      expect(suffix).not.toMatch(/[0O1I]/);
    }
    // The alphabet is what actually gets used; the sample above should reach
    // most of it, which proves the generator is not stuck on a subset.
    expect(seen.size).toBeGreaterThanOrEqual(24);
  });

  it("has an alphabet that excludes the four ambiguous characters", () => {
    expect(LOCATION_CODE_ALPHABET).not.toContain("0");
    expect(LOCATION_CODE_ALPHABET).not.toContain("O");
    expect(LOCATION_CODE_ALPHABET).not.toContain("1");
    expect(LOCATION_CODE_ALPHABET).not.toContain("I");
  });

  it("rejects values that are not in the convention", () => {
    for (const bad of [
      "LOC-ABC",
      "LOC-ABCDEFG",
      "ACC-001",
      "loc-abcdef",
      "LOC-ABCDE0",
      "LOC-ABCDEI",
      "LOCABCDEF",
      "",
    ]) {
      expect(isLocationCode(bad)).toBe(false);
    }
  });
});

describe("unique allocation", () => {
  it("retries past an already-taken code", async () => {
    const taken = new Set(["LOC-AAAAAA", "LOC-BBBBBB"]);
    const candidates = ["LOC-AAAAAA", "LOC-BBBBBB", "LOC-CCCCCC"];
    let index = 0;
    const code = await generateUniqueLocationCode(
      async (candidate) => taken.has(candidate),
      { candidate: () => candidates[index++] }
    );
    expect(code).toBe("LOC-CCCCCC");
    expect(index).toBe(3);
  });

  it("gives up after the attempt budget instead of looping forever", async () => {
    await expect(
      generateUniqueLocationCode(async () => true, {
        candidate: () => "LOC-ZZZZZZ",
        attempts: 4,
      })
    ).rejects.toThrow(/unique location code/i);
  });

  it("recognises a code conflict but not an unrelated unique violation", () => {
    expect(isLocationCodeConflict({ code: "P2002", meta: { target: ["tenantId", "code"] } })).toBe(
      true
    );
    expect(isLocationCodeConflict({ code: "P2002", meta: { target: "code" } })).toBe(true);
    expect(
      isLocationCodeConflict({ code: "P2002", meta: { target: ["tenantId", "idempotencyKey"] } })
    ).toBe(false);
    expect(isLocationCodeConflict(new Error("boom"))).toBe(false);
  });
});
