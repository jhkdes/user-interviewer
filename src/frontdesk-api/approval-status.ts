import type { Interview } from "@/domain";

export type FrontDeskStatus =
  | { kind: "approved"; participantId: string; approvedAt: Date }
  | { kind: "withdrawn"; participantId: string; withdrawnAt: Date | null }
  | { kind: "not-approved" };

/** Where an interview stands with Front Desk, from its `anonymization` state. */
export function frontDeskStatus(interview: Pick<Interview, "anonymization">): FrontDeskStatus {
  const a = interview.anonymization;
  if (a.approvedAt && a.publicParticipantId) {
    return { kind: "approved", participantId: a.publicParticipantId, approvedAt: a.approvedAt };
  }
  if (a.publicParticipantId) {
    return { kind: "withdrawn", participantId: a.publicParticipantId, withdrawnAt: a.withdrawnAt };
  }
  return { kind: "not-approved" };
}

/**
 * Why an interview can't be approved for Front Desk yet, or null when it can.
 * Mirrors the checks in `fdapi_approve` (migration 0034), which has the final say.
 */
export function approvalBlocker(
  interview: Pick<Interview, "status" | "transcript" | "redactedTranscript">,
): string | null {
  if (interview.status !== "completed") return "Only completed interviews can be approved.";
  if (!interview.transcript || interview.transcript.length === 0) {
    return "This interview has no transcript.";
  }
  if (!interview.redactedTranscript || interview.redactedTranscript.length === 0) {
    return "Save a redacted transcript first.";
  }
  return null;
}
