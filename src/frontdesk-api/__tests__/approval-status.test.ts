import { describe, expect, it } from "vitest";
import { NO_ANONYMIZATION, type TranscriptEntry } from "@/domain";
import { approvalBlocker, frontDeskStatus } from "../approval-status";

const TURNS: TranscriptEntry[] = [{ speaker: "interviewer", text: "Hi", timestampMs: 0 }];
const approvedAt = new Date("2026-12-08T10:00:00Z");
const withdrawnAt = new Date("2026-12-08T11:00:00Z");

describe("frontDeskStatus", () => {
  it("is not-approved before any approval", () => {
    expect(frontDeskStatus({ anonymization: NO_ANONYMIZATION })).toEqual({ kind: "not-approved" });
  });

  it("is approved with the participant ID", () => {
    expect(
      frontDeskStatus({
        anonymization: { ...NO_ANONYMIZATION, approvedAt, publicParticipantId: "P3", version: "v" },
      }),
    ).toEqual({ kind: "approved", participantId: "P3", approvedAt });
  });

  it("is withdrawn once approved and then withdrawn", () => {
    expect(
      frontDeskStatus({
        anonymization: {
          ...NO_ANONYMIZATION,
          withdrawnAt,
          publicParticipantId: "P3",
          version: "v",
        },
      }),
    ).toEqual({ kind: "withdrawn", participantId: "P3", withdrawnAt });
  });
});

describe("approvalBlocker", () => {
  const ready = { status: "completed" as const, transcript: TURNS, redactedTranscript: TURNS };

  it("allows a completed interview with a saved redacted transcript", () => {
    expect(approvalBlocker(ready)).toBeNull();
  });

  it.each([
    ["not completed", { ...ready, status: "in-progress" as const }, /completed/],
    ["no transcript", { ...ready, transcript: null }, /no transcript/],
    ["empty transcript", { ...ready, transcript: [] }, /no transcript/],
    ["no saved redaction", { ...ready, redactedTranscript: null }, /Save a redacted/],
    ["empty saved redaction", { ...ready, redactedTranscript: [] }, /Save a redacted/],
  ])("explains why when %s", (_label, interview, message) => {
    expect(approvalBlocker(interview)).toMatch(message);
  });
});
