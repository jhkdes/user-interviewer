import { describe, expect, it } from "vitest";
import { diffWords, type DiffSegment } from "../word-diff";

const join = (segments: DiffSegment[], keep: DiffSegment["type"]) =>
  segments
    .filter((s) => s.type === "same" || s.type === keep)
    .map((s) => s.text)
    .join("");

describe("diffWords", () => {
  it("marks a replaced name as removed then added", () => {
    expect(diffWords("Hi Jae, how are you?", "Hi [Participant], how are you?")).toEqual([
      { type: "same", text: "Hi " },
      { type: "removed", text: "Jae, " },
      { type: "added", text: "[Participant], " },
      { type: "same", text: "how are you?" },
    ]);
  });

  it("returns one same segment for identical text", () => {
    expect(diffWords("No change here.", "No change here.")).toEqual([
      { type: "same", text: "No change here." },
    ]);
  });

  it("handles empty text on either side", () => {
    expect(diffWords("", "")).toEqual([]);
    expect(diffWords("", "added")).toEqual([{ type: "added", text: "added" }]);
    expect(diffWords("gone", "")).toEqual([{ type: "removed", text: "gone" }]);
  });

  it.each([
    ["I work at Acme in Boston with Priya.", "I work at [Company] in [City] with [Name]."],
    ["  leading and trailing  ", "leading and trailing"],
    ["one\ntwo  three", "one two three four"],
    ["Email me at sam@example.com today", "Email me at [Email] today"],
  ])("rebuilds both sides exactly: %j -> %j", (before, after) => {
    const segments = diffWords(before, after);
    expect(join(segments, "removed")).toBe(before);
    expect(join(segments, "added")).toBe(after);
  });
});
