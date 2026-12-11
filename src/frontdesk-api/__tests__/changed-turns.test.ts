import { describe, expect, it } from "vitest";
import type { TranscriptEntry } from "@/domain";
import { changedTurns } from "../changed-turns";

const turn = (speaker: "interviewer" | "participant", text: string): TranscriptEntry => ({
  speaker,
  text,
  timestampMs: 0,
});

describe("changedTurns", () => {
  it("lists only the turns whose text changed, with a word diff", () => {
    const original = [turn("interviewer", "Hi Sam."), turn("participant", "I work at Acme.")];
    const redacted = [turn("interviewer", "Hi Sam."), turn("participant", "I work at [Company].")];

    expect(changedTurns(original, redacted)).toEqual([
      {
        index: 1,
        speaker: "participant",
        segments: [
          { type: "same", text: "I work at " },
          { type: "removed", text: "Acme." },
          { type: "added", text: "[Company]." },
        ],
      },
    ]);
  });

  it("is empty when nothing changed", () => {
    const t = [turn("participant", "Hello.")];
    expect(changedTurns(t, t)).toEqual([]);
  });

  it("is null when the turns can't be paired", () => {
    expect(changedTurns([turn("participant", "a")], [])).toBeNull();
    expect(changedTurns(null, [turn("participant", "a")])).toBeNull();
    expect(changedTurns([turn("participant", "a")], null)).toBeNull();
  });
});
