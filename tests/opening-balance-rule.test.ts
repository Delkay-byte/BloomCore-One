import { describe, expect, it } from "vitest";
import {
  OPENING_EXPLANATION_MIN_LENGTH,
  OPENING_EXPLANATION_REFUSAL,
  isOpeningExplanationMissing,
} from "@/lib/opening-balance";

describe("opening-balance explanation rule", () => {
  it("requires nothing when the opening matches the previous close", () => {
    expect(isOpeningExplanationMissing(false, "")).toBe(false);
    expect(isOpeningExplanationMissing(false, null)).toBe(false);
  });

  it("requires an explanation for a material difference with no text", () => {
    expect(isOpeningExplanationMissing(true, "")).toBe(true);
    expect(isOpeningExplanationMissing(true, null)).toBe(true);
    expect(isOpeningExplanationMissing(true, "   ")).toBe(true);
  });

  it("rejects an explanation below the minimum length", () => {
    const tooShort = "a".repeat(OPENING_EXPLANATION_MIN_LENGTH - 1);
    expect(isOpeningExplanationMissing(true, tooShort)).toBe(true);
  });

  it("accepts an explanation at the minimum length, ignoring surrounding spaces", () => {
    const exact = "a".repeat(OPENING_EXPLANATION_MIN_LENGTH);
    expect(isOpeningExplanationMissing(true, exact)).toBe(false);
    expect(isOpeningExplanationMissing(true, `   ${exact}   `)).toBe(false);
  });
});

describe("opening-balance refusal wording", () => {
  it("names the opening balances field, not the closing shortage field", () => {
    expect(OPENING_EXPLANATION_REFUSAL).toMatch(/Opening balances/i);
    expect(OPENING_EXPLANATION_REFUSAL).toMatch(/before submitting/i);
    expect(OPENING_EXPLANATION_REFUSAL).not.toMatch(/before saving/i);
    expect(OPENING_EXPLANATION_REFUSAL).not.toMatch(/shortage/i);
  });
});
