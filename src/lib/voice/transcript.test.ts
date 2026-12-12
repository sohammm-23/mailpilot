import { describe, expect, it } from "vitest";

import { mergeTranscript } from "@/lib/voice/transcript";

describe("mergeTranscript", () => {
  it("appends with a single space", () => {
    expect(mergeTranscript("Star recruiters", "about interviews", 600)).toEqual({
      text: "Star recruiters about interviews",
      truncated: false,
    });
  });

  it("does not add a leading space to an empty prompt", () => {
    expect(mergeTranscript("", "  log expenses  ", 600)).toEqual({
      text: "log expenses",
      truncated: false,
    });
  });

  it("trims trailing whitespace from the existing prompt", () => {
    expect(mergeTranscript("Log expenses   ", "to sheets", 600)).toEqual({
      text: "Log expenses to sheets",
      truncated: false,
    });
  });

  it("replaces an interim preview instead of stacking", () => {
    const base = "When a bank SMS says debited";
    const firstInterim = mergeTranscript(base, "log it", 600);
    const secondInterim = mergeTranscript(base, "log it to my sheet", 600);

    expect(firstInterim.text).toBe("When a bank SMS says debited log it");
    expect(secondInterim.text).toBe(
      "When a bank SMS says debited log it to my sheet",
    );
  });

  it("ignores an empty addition", () => {
    expect(mergeTranscript("Star recruiters", "   ", 600)).toEqual({
      text: "Star recruiters",
      truncated: false,
    });
  });

  it("caps at the limit and flags truncation", () => {
    const result = mergeTranscript("a".repeat(590), "bbbbbbbbbbbb", 600);
    expect(result.text).toHaveLength(600);
    expect(result.truncated).toBe(true);
  });

  it("does not flag truncation at exactly the limit", () => {
    const result = mergeTranscript("a".repeat(590), "b".repeat(9), 600);
    expect(result.text).toHaveLength(600);
    expect(result.truncated).toBe(false);
  });

  it("trims a trailing space left by the cut", () => {
    const result = mergeTranscript("a".repeat(599), "b", 600);
    expect(result.text).toBe("a".repeat(599));
    expect(result.truncated).toBe(true);
  });

  it("handles a zero limit", () => {
    expect(mergeTranscript("a", "b", 0)).toEqual({
      text: "",
      truncated: true,
    });
  });
});
