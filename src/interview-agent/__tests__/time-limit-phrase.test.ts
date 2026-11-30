import { describe, expect, it } from "vitest";
import { isTimeLimitGoodbye, VOICE_TIME_CAP_UTTERANCE } from "../time-limit-phrase";

describe("isTimeLimitGoodbye", () => {
  it("recognises the goodbye exactly as the interviewer says it", () => {
    expect(isTimeLimitGoodbye(VOICE_TIME_CAP_UTTERANCE)).toBe(true);
  });

  it("survives the provider's re-transcription: case, punctuation, curly quotes", () => {
    expect(isTimeLimitGoodbye("We’re OUT of time so we’ll wrap up here. Thank you so much!")).toBe(
      true,
    );
  });

  it("does not match ordinary interviewer lines, including the heads-up", () => {
    expect(isTimeLimitGoodbye("Tell me more about that moment.")).toBe(false);
    expect(
      isTimeLimitGoodbye(
        "Just a heads-up: we have about three minutes left, so I'll ask one or two more things. Does that sound good?",
      ),
    ).toBe(false);
  });
});
