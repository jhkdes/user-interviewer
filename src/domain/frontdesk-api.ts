/**
 * Types for the Front Desk API (migration 0034, frontdesk-api-plan.md). Front
 * Desk reads approved, redacted transcripts through /api/frontdesk; these are
 * the shapes the interviewer app works with on the way there.
 */

export type FdapiEventType = "approved" | "withdrawn";

/** One entry of a study's change feed. */
export interface FdapiEvent {
  studyId: string;
  /** Per-study position, starting at 1 and committed in order. */
  seq: number;
  participantId: string;
  type: FdapiEventType;
  /** The approved version. `null` for `withdrawn`. */
  version: string | null;
  at: Date;
}

/** One redacted turn as Front Desk sees it: no timestamp. */
export interface FdapiTurn {
  speaker: "interviewer" | "participant";
  text: string;
}

/** A currently approved transcript, without its text (the manifest view). */
export interface FdapiManifestEntry {
  participantId: string;
  version: string;
  approvedAt: Date;
}

/** A currently approved transcript with its redacted text. */
export interface FdapiApprovedTranscript extends FdapiManifestEntry {
  turns: FdapiTurn[];
}

export type FdapiApproveResult =
  /** Approved now (`approved`) or already approved at this exact version (`already-approved`). */
  | { outcome: "approved" | "already-approved"; participantId: string; version: string }
  /** The saved redacted text isn't the version the reviewer saw. `version` is the current one. */
  | { outcome: "version-mismatch"; version: string }
  /** Not completed, no transcript, or no saved redacted transcript. */
  | { outcome: "not-eligible" }
  | { outcome: "not-found" };

export type FdapiWithdrawResult =
  | { outcome: "withdrawn"; participantId: string }
  | { outcome: "not-approved" }
  | { outcome: "not-found" };

/** A Front Desk API key. Only its hash is stored. */
export interface FdapiApiKey {
  id: string;
  name: string;
  keyHash: string;
  createdAt: Date;
  revokedAt: Date | null;
}

/** An audit entry: which transcript versions a key was sent. */
export interface FdapiAccessEntry {
  keyId: string | null;
  studyId: string;
  endpoint: string;
  versions: { participantId: string; version: string }[];
}
