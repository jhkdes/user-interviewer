import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  FdapiAccessEntry,
  FdapiApiKey,
  FdapiApproveResult,
  FdapiApprovedTranscript,
  FdapiEvent,
  FdapiEventType,
  FdapiManifestEntry,
  FdapiTurn,
  FdapiWithdrawResult,
  TranscriptEntry,
} from "@/domain";
import type { FdapiRepository, ListApprovedOptions } from "../fdapi-repository";

interface EventRow {
  study_id: string;
  seq: number | string;
  participant_id: string;
  type: string;
  version: string | null;
  at: string;
}

interface ApprovedRow {
  public_participant_id: string;
  anonymization_version: string;
  anonymization_approved_at: string;
  redacted_transcript?: unknown;
}

interface ApiKeyRow {
  id: string;
  name: string;
  key_hash: string;
  created_at: string;
  revoked_at: string | null;
}

/** Only these columns are ever read from `interviews` here: no name, email or raw transcript. */
const MANIFEST_COLUMNS = "public_participant_id, anonymization_version, anonymization_approved_at";
const APPROVED_COLUMNS = `${MANIFEST_COLUMNS}, redacted_transcript`;

function toEvent(row: EventRow): FdapiEvent {
  return {
    studyId: row.study_id,
    seq: Number(row.seq),
    participantId: row.participant_id,
    type: row.type as FdapiEventType,
    version: row.version,
    at: new Date(row.at),
  };
}

function toManifestEntry(row: ApprovedRow): FdapiManifestEntry {
  return {
    participantId: row.public_participant_id,
    version: row.anonymization_version,
    approvedAt: new Date(row.anonymization_approved_at),
  };
}

function toTurns(value: unknown): FdapiTurn[] {
  return ((value as TranscriptEntry[] | null) ?? []).map(({ speaker, text }) => ({
    speaker,
    text,
  }));
}

function toApiKey(row: ApiKeyRow): FdapiApiKey {
  return {
    id: row.id,
    name: row.name,
    keyHash: row.key_hash,
    createdAt: new Date(row.created_at),
    revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
  };
}

export class SupabaseFdapiRepository implements FdapiRepository {
  constructor(private readonly client: SupabaseClient) {}

  async transcriptVersion(transcript: TranscriptEntry[]): Promise<string> {
    const { data, error } = await this.client.rpc("fdapi_transcript_version", {
      p_transcript: transcript,
    });
    if (error) throw new Error(`Failed to compute transcript version: ${error.message}`);
    return data as string;
  }

  async approve(
    interviewId: string,
    approvedBy: string,
    expectedVersion: string,
  ): Promise<FdapiApproveResult> {
    const { data, error } = await this.client.rpc("fdapi_approve", {
      p_interview_id: interviewId,
      p_approved_by: approvedBy,
      p_expected_version: expectedVersion,
    });
    if (error) throw new Error(`Failed to approve interview for Front Desk: ${error.message}`);
    return data as FdapiApproveResult;
  }

  async withdraw(interviewId: string): Promise<FdapiWithdrawResult> {
    const { data, error } = await this.client.rpc("fdapi_withdraw", {
      p_interview_id: interviewId,
    });
    if (error) throw new Error(`Failed to withdraw Front Desk approval: ${error.message}`);
    return data as FdapiWithdrawResult;
  }

  async getHeadSeq(studyId: string): Promise<number> {
    const { data, error } = await this.client
      .from("fdapi_study_counters")
      .select("last_seq")
      .eq("study_id", studyId)
      .maybeSingle();
    if (error) throw new Error(`Failed to read the change feed head: ${error.message}`);
    return data ? Number((data as { last_seq: number | string }).last_seq) : 0;
  }

  async listEvents(studyId: string, afterSeq: number, limit: number): Promise<FdapiEvent[]> {
    const { data, error } = await this.client
      .from("fdapi_events")
      .select("study_id, seq, participant_id, type, version, at")
      .eq("study_id", studyId)
      .gt("seq", afterSeq)
      .order("seq", { ascending: true })
      .limit(limit);
    if (error) throw new Error(`Failed to read the change feed: ${error.message}`);
    return (data as EventRow[]).map(toEvent);
  }

  private approvedQuery(columns: string, studyId: string, options: ListApprovedOptions) {
    let query = this.client
      .from("interviews")
      .select(columns)
      .eq("study_id", studyId)
      .not("anonymization_approved_at", "is", null)
      .order("public_participant_id", { ascending: true });
    if (options.afterParticipantId !== undefined) {
      query = query.gt("public_participant_id", options.afterParticipantId);
    }
    if (options.ids !== undefined) query = query.in("public_participant_id", [...options.ids]);
    if (options.limit !== undefined) query = query.limit(options.limit);
    return query;
  }

  async listApproved(
    studyId: string,
    options: ListApprovedOptions = {},
  ): Promise<FdapiApprovedTranscript[]> {
    if (options.ids !== undefined && options.ids.length === 0) return [];
    const { data, error } = await this.approvedQuery(APPROVED_COLUMNS, studyId, options);
    if (error) throw new Error(`Failed to read approved transcripts: ${error.message}`);
    return (data as unknown as ApprovedRow[]).map((row) => ({
      ...toManifestEntry(row),
      turns: toTurns(row.redacted_transcript),
    }));
  }

  async listManifest(
    studyId: string,
    options: Omit<ListApprovedOptions, "ids"> = {},
  ): Promise<FdapiManifestEntry[]> {
    const { data, error } = await this.approvedQuery(MANIFEST_COLUMNS, studyId, options);
    if (error) throw new Error(`Failed to read the approved manifest: ${error.message}`);
    return (data as unknown as ApprovedRow[]).map(toManifestEntry);
  }

  async countApproved(studyId: string): Promise<number> {
    const { count, error } = await this.client
      .from("interviews")
      .select("id", { count: "exact", head: true })
      .eq("study_id", studyId)
      .not("anonymization_approved_at", "is", null);
    if (error) throw new Error(`Failed to count approved transcripts: ${error.message}`);
    return count ?? 0;
  }

  async createApiKey(name: string, keyHash: string): Promise<FdapiApiKey> {
    const { data, error } = await this.client
      .from("fdapi_api_keys")
      .insert({ name, key_hash: keyHash })
      .select()
      .single();
    if (error) throw new Error(`Failed to create Front Desk API key: ${error.message}`);
    return toApiKey(data as ApiKeyRow);
  }

  async listApiKeys(): Promise<FdapiApiKey[]> {
    const { data, error } = await this.client.from("fdapi_api_keys").select();
    if (error) throw new Error(`Failed to list Front Desk API keys: ${error.message}`);
    return (data as ApiKeyRow[]).map(toApiKey);
  }

  async grantStudy(keyId: string, studyId: string): Promise<void> {
    const { error } = await this.client
      .from("fdapi_key_studies")
      .upsert(
        { key_id: keyId, study_id: studyId },
        { onConflict: "key_id,study_id", ignoreDuplicates: true },
      );
    if (error) throw new Error(`Failed to grant study to Front Desk API key: ${error.message}`);
  }

  async isStudyInScope(keyId: string, studyId: string): Promise<boolean> {
    const { data, error } = await this.client
      .from("fdapi_key_studies")
      .select("study_id")
      .eq("key_id", keyId)
      .eq("study_id", studyId)
      .maybeSingle();
    if (error) throw new Error(`Failed to check Front Desk API key scope: ${error.message}`);
    return data !== null;
  }

  async listScope(keyId: string): Promise<string[]> {
    const { data, error } = await this.client
      .from("fdapi_key_studies")
      .select("study_id")
      .eq("key_id", keyId)
      .order("study_id", { ascending: true });
    if (error) throw new Error(`Failed to list Front Desk API key scope: ${error.message}`);
    return (data as { study_id: string }[]).map((row) => row.study_id);
  }

  async removeStudy(keyId: string, studyId: string): Promise<void> {
    const { error } = await this.client
      .from("fdapi_key_studies")
      .delete()
      .eq("key_id", keyId)
      .eq("study_id", studyId);
    if (error) throw new Error(`Failed to remove study from Front Desk API key: ${error.message}`);
  }

  async revokeApiKey(keyId: string): Promise<FdapiApiKey | null> {
    // Only an active key gets a revocation time, so revoking twice keeps the first.
    const { error } = await this.client
      .from("fdapi_api_keys")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", keyId)
      .is("revoked_at", null);
    if (error) throw new Error(`Failed to revoke Front Desk API key: ${error.message}`);
    const { data, error: readError } = await this.client
      .from("fdapi_api_keys")
      .select()
      .eq("id", keyId)
      .maybeSingle();
    if (readError) throw new Error(`Failed to read Front Desk API key: ${readError.message}`);
    return data ? toApiKey(data as ApiKeyRow) : null;
  }

  async takeRateLimitToken(keyId: string): Promise<number> {
    const { data, error } = await this.client.rpc("fdapi_rate_limit_take", { p_key_id: keyId });
    if (error) throw new Error(`Failed to take a rate-limit token: ${error.message}`);
    return data as number;
  }

  async logAccess(entry: FdapiAccessEntry): Promise<void> {
    const { error } = await this.client.rpc("fdapi_log_access", {
      p_key_id: entry.keyId,
      p_study_id: entry.studyId,
      p_endpoint: entry.endpoint,
      p_versions: entry.versions,
    });
    if (error) throw new Error(`Failed to write the Front Desk access log: ${error.message}`);
  }
}
