import { randomUUID } from "node:crypto";
import type {
  FdapiAccessEntry,
  FdapiApiKey,
  FdapiApproveResult,
  FdapiApprovedTranscript,
  FdapiEvent,
  FdapiEventType,
  FdapiManifestEntry,
  FdapiWithdrawResult,
  Interview,
  TranscriptEntry,
} from "@/domain";
import { transcriptVersion } from "@/frontdesk-api/transcript-version";
import type { FdapiRepository, ListApprovedOptions } from "../fdapi-repository";
import type { InMemoryInterviewRepository } from "./in-memory-interview-repository";

const BURST = 30;
const PER_SECOND = 2;

/** Plain string order, like the database's `collate "C"` for ASCII IDs. */
function byParticipantId(a: { participantId: string }, b: { participantId: string }) {
  return a.participantId < b.participantId ? -1 : a.participantId > b.participantId ? 1 : 0;
}

function isEligible(interview: Interview): boolean {
  return (
    interview.status === "completed" &&
    (interview.transcript?.length ?? 0) > 0 &&
    (interview.redactedTranscript?.length ?? 0) > 0
  );
}

/**
 * In-memory FdapiRepository. It works on an InMemoryInterviewRepository's
 * interviews and registers hooks on it that imitate migration 0034's
 * triggers: changing approved redacted text, or deleting an approved
 * interview, writes a `withdrawn` event.
 */
export class InMemoryFdapiRepository implements FdapiRepository {
  private events = new Map<string, FdapiEvent[]>();
  private participantNumbers = new Map<string, number>();
  private keys = new Map<string, FdapiApiKey>();
  private scopes = new Map<string, Set<string>>();
  private buckets = new Map<string, { tokens: number; refilledAt: number }>();
  /** Every audit entry written. For tests. */
  readonly accessLog: (FdapiAccessEntry & { at: Date })[] = [];

  constructor(
    private readonly interviews: InMemoryInterviewRepository,
    private readonly now: () => Date = () => new Date(),
  ) {
    interviews.addHooks({
      beforeUpdate: (current, next) => {
        if (!current.anonymization.approvedAt) return next;
        if (transcriptVersion(next.redactedTranscript) === current.anonymization.version)
          return next;
        this.writeEvent(
          current.studyId,
          current.anonymization.publicParticipantId!,
          "withdrawn",
          null,
        );
        return {
          ...next,
          anonymization: { ...next.anonymization, approvedAt: null, withdrawnAt: this.now() },
        };
      },
      beforeDelete: (current) => {
        if (!current.anonymization.approvedAt) return;
        this.writeEvent(
          current.studyId,
          current.anonymization.publicParticipantId!,
          "withdrawn",
          null,
        );
      },
    });
  }

  private writeEvent(
    studyId: string,
    participantId: string,
    type: FdapiEventType,
    version: string | null,
  ) {
    const list = this.events.get(studyId) ?? [];
    list.push({ studyId, seq: list.length + 1, participantId, type, version, at: this.now() });
    this.events.set(studyId, list);
  }

  async transcriptVersion(transcript: TranscriptEntry[]): Promise<string> {
    return transcriptVersion(transcript)!;
  }

  async approve(
    interviewId: string,
    approvedBy: string,
    expectedVersion: string,
  ): Promise<FdapiApproveResult> {
    const interview = await this.interviews.getById(interviewId);
    if (!interview) return { outcome: "not-found" };
    if (!isEligible(interview)) return { outcome: "not-eligible" };

    const version = transcriptVersion(interview.redactedTranscript)!;
    if (version !== expectedVersion) return { outcome: "version-mismatch", version };

    const current = interview.anonymization;
    if (current.approvedAt && current.version === version) {
      return { outcome: "already-approved", participantId: current.publicParticipantId!, version };
    }

    let participantId = current.publicParticipantId;
    if (!participantId) {
      const next = (this.participantNumbers.get(interview.studyId) ?? 0) + 1;
      this.participantNumbers.set(interview.studyId, next);
      participantId = `P${next}`;
    }

    this.interviews.setAnonymization(interviewId, {
      approvedAt: this.now(),
      approvedBy,
      version,
      withdrawnAt: null,
      publicParticipantId: participantId,
    });
    this.writeEvent(interview.studyId, participantId, "approved", version);
    return { outcome: "approved", participantId, version };
  }

  async withdraw(interviewId: string): Promise<FdapiWithdrawResult> {
    const interview = await this.interviews.getById(interviewId);
    if (!interview) return { outcome: "not-found" };
    if (!interview.anonymization.approvedAt) return { outcome: "not-approved" };

    const participantId = interview.anonymization.publicParticipantId!;
    this.interviews.setAnonymization(interviewId, {
      ...interview.anonymization,
      approvedAt: null,
      withdrawnAt: this.now(),
    });
    this.writeEvent(interview.studyId, participantId, "withdrawn", null);
    return { outcome: "withdrawn", participantId };
  }

  async getHeadSeq(studyId: string): Promise<number> {
    return this.events.get(studyId)?.length ?? 0;
  }

  async listEvents(studyId: string, afterSeq: number, limit: number): Promise<FdapiEvent[]> {
    return (this.events.get(studyId) ?? [])
      .filter((e) => e.seq > afterSeq)
      .slice(0, limit)
      .map((e) => ({ ...e }));
  }

  private async approvedInterviews(studyId: string, options: ListApprovedOptions) {
    const ids = options.ids ? new Set(options.ids) : null;
    const after = options.afterParticipantId;
    const approved = (await this.interviews.listByStudyId(studyId))
      .filter((i) => i.anonymization.approvedAt !== null)
      .map((i) => ({ interview: i, participantId: i.anonymization.publicParticipantId! }))
      .filter((a) => (ids ? ids.has(a.participantId) : true))
      .filter((a) => (after !== undefined ? a.participantId > after : true))
      .sort(byParticipantId);
    return options.limit !== undefined ? approved.slice(0, options.limit) : approved;
  }

  async listApproved(
    studyId: string,
    options: ListApprovedOptions = {},
  ): Promise<FdapiApprovedTranscript[]> {
    return (await this.approvedInterviews(studyId, options)).map(
      ({ interview, participantId }) => ({
        participantId,
        version: interview.anonymization.version!,
        approvedAt: interview.anonymization.approvedAt!,
        turns: (interview.redactedTranscript ?? []).map(({ speaker, text }) => ({ speaker, text })),
      }),
    );
  }

  async listManifest(
    studyId: string,
    options: Omit<ListApprovedOptions, "ids"> = {},
  ): Promise<FdapiManifestEntry[]> {
    return (await this.approvedInterviews(studyId, options)).map(
      ({ interview, participantId }) => ({
        participantId,
        version: interview.anonymization.version!,
        approvedAt: interview.anonymization.approvedAt!,
      }),
    );
  }

  async countApproved(studyId: string): Promise<number> {
    return (await this.approvedInterviews(studyId, {})).length;
  }

  async createApiKey(name: string, keyHash: string): Promise<FdapiApiKey> {
    if ([...this.keys.values()].some((k) => k.name === name || k.keyHash === keyHash)) {
      throw new Error("A Front Desk API key with this name or hash already exists");
    }
    const key: FdapiApiKey = {
      id: randomUUID(),
      name,
      keyHash,
      createdAt: this.now(),
      revokedAt: null,
    };
    this.keys.set(key.id, key);
    return { ...key };
  }

  async listApiKeys(): Promise<FdapiApiKey[]> {
    return [...this.keys.values()].map((k) => ({ ...k }));
  }

  async grantStudy(keyId: string, studyId: string): Promise<void> {
    if (!this.keys.has(keyId)) throw new Error(`Front Desk API key not found: ${keyId}`);
    const scope = this.scopes.get(keyId) ?? new Set<string>();
    scope.add(studyId);
    this.scopes.set(keyId, scope);
  }

  async isStudyInScope(keyId: string, studyId: string): Promise<boolean> {
    return this.scopes.get(keyId)?.has(studyId) ?? false;
  }

  async listScope(keyId: string): Promise<string[]> {
    return [...(this.scopes.get(keyId) ?? [])].sort();
  }

  async removeStudy(keyId: string, studyId: string): Promise<void> {
    this.scopes.get(keyId)?.delete(studyId);
  }

  async revokeApiKey(keyId: string): Promise<FdapiApiKey | null> {
    const key = this.keys.get(keyId);
    if (!key) return null;
    key.revokedAt ??= this.now();
    return { ...key };
  }

  async takeRateLimitToken(keyId: string): Promise<number> {
    const now = this.now().getTime();
    const bucket = this.buckets.get(keyId) ?? { tokens: BURST, refilledAt: now };
    const tokens = Math.min(
      BURST,
      bucket.tokens + (Math.max(now - bucket.refilledAt, 0) / 1000) * PER_SECOND,
    );
    if (tokens >= 1) {
      this.buckets.set(keyId, { tokens: tokens - 1, refilledAt: now });
      return 0;
    }
    this.buckets.set(keyId, { tokens, refilledAt: now });
    return Math.max(Math.ceil((1 - tokens) / PER_SECOND), 1);
  }

  async logAccess(entry: FdapiAccessEntry): Promise<void> {
    this.accessLog.push({
      ...entry,
      versions: entry.versions.map((v) => ({ ...v })),
      at: this.now(),
    });
  }
}
