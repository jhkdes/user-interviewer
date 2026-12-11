import { randomUUID } from "node:crypto";
import { NO_ANONYMIZATION, type Interview, type InterviewAnonymization } from "@/domain";
import type {
  CreateInterviewInput,
  InterviewRepository,
  InterviewUpdate,
} from "../interview-repository";

/**
 * Stand-ins for database triggers on `interviews`. The in-memory Front Desk
 * repository registers these to imitate migration 0034's triggers, which
 * withdraw an approval when approved redacted text changes or the interview is
 * deleted.
 */
export interface InMemoryInterviewHooks {
  /** Called with the stored interview and the result of applying the patch; returns what to store. */
  beforeUpdate?(current: Interview, next: Interview): Interview;
  beforeDelete?(current: Interview): void;
}

function copy(interview: Interview): Interview {
  return { ...interview, anonymization: { ...interview.anonymization } };
}

export class InMemoryInterviewRepository implements InterviewRepository {
  private interviews = new Map<string, Interview>();
  private hooks: InMemoryInterviewHooks[] = [];

  /** Registers trigger stand-ins. In-memory only. */
  addHooks(hooks: InMemoryInterviewHooks): void {
    this.hooks.push(hooks);
  }

  /** Sets the approval state directly, without running hooks. For the in-memory Front Desk repository only. */
  setAnonymization(id: string, anonymization: InterviewAnonymization): void {
    const interview = this.interviews.get(id);
    if (!interview) throw new Error(`Interview not found: ${id}`);
    this.interviews.set(id, { ...interview, anonymization: { ...anonymization } });
  }

  async create(input: CreateInterviewInput): Promise<Interview> {
    const interview: Interview = {
      id: randomUUID(),
      studyId: input.studyId,
      firstName: input.firstName,
      email: input.email,
      roleDescription: input.roleDescription ?? null,
      status: "pending",
      consentGivenAt: null,
      transcript: null,
      recordingUrl: null,
      vapiCallId: null,
      voiceProvider: input.voiceProvider ?? "vapi",
      elevenLabsConversationId: null,
      createdAt: new Date(),
      startedAt: null,
      completedAt: null,
      summaryEmailSentAt: null,
      deviceType: input.deviceType ?? null,
      endedReason: null,
      endCause: null,
      endDetail: null,
      backgroundedAt: null,
      screenerAnswers: input.screenerAnswers ?? null,
      timeCheckAskedAt: null,
      extensionGranted: null,
      secondTimeCheckAskedAt: null,
      openFloorAskedAt: null,
      trackingId: input.trackingId ?? null,
      redactedTranscript: null,
      redactedAt: null,
      mode: input.mode ?? "voice",
      lastActivityAt: null,
      idleNudgeSentAt: null,
      switchedToTextAt: null,
      invitationId: null,
      snapshot: null,
      anonymization: { ...NO_ANONYMIZATION },
    };
    this.interviews.set(interview.id, interview);
    return copy(interview);
  }

  async getById(id: string): Promise<Interview | null> {
    const interview = this.interviews.get(id);
    return interview ? copy(interview) : null;
  }

  async countCompletedWithTranscript(studyId: string): Promise<number> {
    return [...this.interviews.values()].filter(
      (i) =>
        i.studyId === studyId &&
        i.status === "completed" &&
        i.transcript !== null &&
        i.transcript.length > 0,
    ).length;
  }

  async listActiveTextInterviews(): Promise<Interview[]> {
    return [...this.interviews.values()]
      .filter((i) => i.mode === "text" && i.status === "in-progress")
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map(copy);
  }

  async listByStudyId(studyId: string): Promise<Interview[]> {
    return [...this.interviews.values()].filter((i) => i.studyId === studyId).map(copy);
  }

  async update(id: string, patch: InterviewUpdate): Promise<Interview> {
    const interview = this.interviews.get(id);
    if (!interview) throw new Error(`Interview not found: ${id}`);
    let updated: Interview = { ...copy(interview), ...patch };
    for (const hooks of this.hooks) {
      if (hooks.beforeUpdate) updated = hooks.beforeUpdate(copy(interview), updated);
    }
    this.interviews.set(id, updated);
    return copy(updated);
  }

  async updateIfNotCompleted(id: string, patch: InterviewUpdate): Promise<Interview | null> {
    const interview = this.interviews.get(id);
    if (!interview) throw new Error(`Interview not found: ${id}`);
    if (interview.status === "completed") return null;
    return this.update(id, patch);
  }

  async delete(id: string): Promise<void> {
    const interview = this.interviews.get(id);
    if (!interview) throw new Error(`Interview not found: ${id}`);
    for (const hooks of this.hooks) hooks.beforeDelete?.(copy(interview));
    this.interviews.delete(id);
  }
}
