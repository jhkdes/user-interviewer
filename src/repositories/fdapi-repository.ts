import type {
  FdapiAccessEntry,
  FdapiApiKey,
  FdapiApproveResult,
  FdapiApprovedTranscript,
  FdapiEvent,
  FdapiManifestEntry,
  FdapiWithdrawResult,
  TranscriptEntry,
} from "@/domain";

export interface ListApprovedOptions {
  /** Keyset position: only participants whose ID sorts after this one. */
  afterParticipantId?: string;
  /** At most this many. */
  limit?: number;
  /** Only these participant IDs. Unknown or unapproved IDs are left out without an error. */
  ids?: readonly string[];
}

/**
 * Approval state and the change feed behind the Front Desk API (migration
 * 0034). Interviewer-app internal: Front Desk itself never touches this data
 * except through /api/frontdesk.
 *
 * Participant IDs sort as plain strings ("P10" before "P2"), matching the
 * column's `collate "C"`.
 */
export interface FdapiRepository {
  /** The version (content hash) of a redacted transcript, as approve compares it. */
  transcriptVersion(transcript: TranscriptEntry[]): Promise<string>;

  /**
   * Approves the interview's saved redacted transcript, if it is still the
   * version the reviewer saw (`expectedVersion`). Assigns a participant ID at
   * first approval and writes an `approved` event.
   */
  approve(
    interviewId: string,
    approvedBy: string,
    expectedVersion: string,
  ): Promise<FdapiApproveResult>;

  /** Withdraws an approval and writes a `withdrawn` event. */
  withdraw(interviewId: string): Promise<FdapiWithdrawResult>;

  /** The study's latest event seq, or 0 if it has none. */
  getHeadSeq(studyId: string): Promise<number>;

  /** Events with seq greater than `afterSeq`, oldest first, at most `limit`. */
  listEvents(studyId: string, afterSeq: number, limit: number): Promise<FdapiEvent[]>;

  /** Currently approved transcripts with their redacted turns, ordered by participant ID. */
  listApproved(studyId: string, options?: ListApprovedOptions): Promise<FdapiApprovedTranscript[]>;

  /** Currently approved transcripts without their text, ordered by participant ID. */
  listManifest(
    studyId: string,
    options?: Omit<ListApprovedOptions, "ids">,
  ): Promise<FdapiManifestEntry[]>;

  /** How many of the study's transcripts are currently approved. */
  countApproved(studyId: string): Promise<number>;

  createApiKey(name: string, keyHash: string): Promise<FdapiApiKey>;
  /** Every key, revoked ones included; the caller compares hashes in constant time. */
  listApiKeys(): Promise<FdapiApiKey[]>;
  /** Lets the key read the study. Granting twice is a no-op. */
  grantStudy(keyId: string, studyId: string): Promise<void>;
  /** Whether the key may read the study. False for an unknown study. */
  isStudyInScope(keyId: string, studyId: string): Promise<boolean>;
  /** The studies the key may read. */
  listScope(keyId: string): Promise<string[]>;
  /** Stops the key reading the study. A no-op if it couldn't. */
  removeStudy(keyId: string, studyId: string): Promise<void>;
  /** Revokes the key: it stops working at once. Revoking twice keeps the first time. Null for an unknown key. */
  revokeApiKey(keyId: string): Promise<FdapiApiKey | null>;

  /**
   * Takes one token from the key's rate-limit bucket (burst 30, refilled at 2 a
   * second). Returns 0 when the request is allowed, otherwise the whole seconds
   * to wait before retrying.
   */
  takeRateLimitToken(keyId: string): Promise<number>;

  /** Records which transcript versions a key was sent. */
  logAccess(entry: FdapiAccessEntry): Promise<void>;
}
