import { describe, expect, it } from "vitest";
import type { TranscriptEntry } from "@/domain";
import { FakeLLMProvider } from "@/llm";
import { detectProperNouns } from "../detect";

const transcript: TranscriptEntry[] = [
  { speaker: "interviewer", text: "Thanks for joining, jay.", timestampMs: 0 },
  { speaker: "participant", text: "Sure. I'm a PM at Acme, we use Jira.", timestampMs: 1000 },
];

describe("detectProperNouns", () => {
  it("sends the transcript without timestamps and keeps what the LLM found", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptProperNouns({
      properNouns: [
        { text: "jay", kind: "person" },
        { text: "Acme", kind: "company" },
        { text: "Jira", kind: "product" },
      ],
    });

    const nouns = await detectProperNouns(llm, transcript, "Jae");

    expect(llm.calls.detectProperNouns[0].transcript[0]).toEqual({
      speaker: "interviewer",
      text: "Thanks for joining, jay.",
    });
    expect(nouns).toEqual([
      { text: "jay", kind: "person" },
      { text: "Acme", kind: "company" },
      { text: "Jira", kind: "product" },
    ]);
  });

  it("drops invented, blank, placeholder, duplicate and unknown-kind entries", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptProperNouns({
      properNouns: [
        { text: " Acme ", kind: "company" },
        { text: "acme", kind: "company" },
        { text: "Globex", kind: "company" },
        { text: "", kind: "other" },
        { text: "[Participant]", kind: "person" },
        { text: "Jira", kind: "tool" as never },
      ],
    });

    expect(await detectProperNouns(llm, transcript, "")).toEqual([
      { text: "Acme", kind: "company" },
    ]);
  });

  it("always includes the participant's first name when it appears", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptProperNouns({ properNouns: [] });
    expect(await detectProperNouns(llm, transcript, " Jay ")).toEqual([
      { text: "Jay", kind: "person" },
    ]);
    expect(await detectProperNouns(llm, transcript, "Jae")).toEqual([]);
  });
});
