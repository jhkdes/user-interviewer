import type { InterviewSnapshot } from "./partner-invitation";
import type { VoiceProvider } from "./study";

export type InterviewStatus = "pending" | "in-progress" | "completed" | "expired";

/** How the participant is taking the interview. `"text"` (typing in a chat window) is only offered for feedback-type studies — see TEXT_INTERVIEW_MODE.md. */
export type InterviewMode = "voice" | "text";

export interface TranscriptEntry {
  speaker: "interviewer" | "participant";
  text: string;
  timestampMs: number;
}

export interface Interview {
  id: string;
  studyId: string;
  firstName: string;
  email: string;
  /** No longer collected on the intake form (M13) — the interviewer asks for it conversationally as the opening question instead. Backfilled from the transcript once the interview completes, if the participant clearly stated one (see summary-service); stays `null` otherwise. */
  roleDescription: string | null;
  status: InterviewStatus;
  consentGivenAt: Date | null;
  transcript: TranscriptEntry[] | null;
  /**
   * Vapi-hosted call recording URL captured at end-of-call-report time — no
   * separate audio storage for MVP (see REQUIREMENTS.md). This specific URL
   * is not reliably playable (Vapi's HIPAA-compliant storage requires signed
   * requests); `vapiCallId` below is what dashboard playback actually uses
   * to fetch a fresh, working presigned URL on demand.
   */
  recordingUrl: string | null;
  /** Vapi's call id — used to fetch a fresh presigned recording URL from Vapi's REST API at view time, since presigned URLs expire (~33 min) and can't be stored once and reused indefinitely. */
  vapiCallId: string | null;
  /** Which voice platform ran this interview's call — copied from the study's `voiceProvider` at creation time, so it stays stable even if the study's setting changes later. Determines which of `vapiCallId`/`elevenLabsConversationId` is populated. */
  voiceProvider: VoiceProvider;
  /**
   * ElevenLabs' conversation id — analogue of `vapiCallId`. `null` for Vapi
   * interviews. Used to fetch the recording on demand from ElevenLabs'
   * conversation-audio API at view time (see
   * src/lib/elevenlabs/client.ts's fetchConversationAudio), the same
   * pull-based posture as `vapiCallId` above rather than anything pushed via
   * webhook.
   */
  elevenLabsConversationId: string | null;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  /** When the post-interview "here's what you told us" summary email (#6) was actually sent. `null` until then — including when it's never been attempted, failed, or was intentionally skipped for a non-substantive summary — so `scripts/resend-summary-emails.ts` can find and backfill it later. */
  summaryEmailSentAt: Date | null;
  /** Best-effort UA-based detection at intake time: `"desktop" | "mobile"`. `null` for interviews created before this field existed. Not authoritative (e.g. iPadOS Safari often reports a desktop-like UA) — informational only. */
  deviceType: string | null;
  /** Vapi's raw `endedReason` from the end-of-call-report (e.g. `"assistant-said-end-call-phrase"`, `"silence-timeout"`) — captured as-is, no in-house taxonomy on top. `null` until the call ends. */
  endedReason: string | null;
  /** How the voice call ended: "finished" (the interviewer wrapped up), "time-limit" (the interview reached its hard stop and the app ended the call, often mid-conversation) or "interrupted" (any other way: lost connection, long silence, the participant left, a provider error). `null` for typed interviews and ones that ended before this was tracked. */
  endCause: CallEndCause | null;
  /** The provider's own words about why the call ended, kept for diagnosing an interrupted call. */
  endDetail: CallEndDetail | null;
  /** Set client-side the first time the browser tab is backgrounded/hidden while this interview's call is in progress (see live-call.tsx). Overwritten on repeat backgrounding events — holds the most recent one. `null` if backgrounding was never detected. */
  backgroundedAt: Date | null;
  /** Pre-call screener answers (see the study's own preInterviewQuestions — Study.preInterviewQuestions), keyed by question id. Values are a single selected option, or an array for multi-select questions. `null` if the participant answered none of them (they're all optional). Shared with the AI interviewer as context — see system-prompt.ts's formatScreenerContext. */
  screenerAnswers: Record<string, string | string[]> | null;
  /** When InterviewAgent deterministically injected the "we're running low on time, can you keep going?" check-in (see termination.ts's SOFT_CAP_MS) — scripted rather than left to the LLM, since it proved unreliable at noticing the cue on its own. `null` until that turn happens; once set, it's asked exactly once per interview. */
  timeCheckAskedAt: Date | null;
  /** Whether the participant agreed (`true`) or declined (`false`) to extend the interview past the base 15-minute cap, decided on the turn immediately following the `timeCheckAskedAt` check-in — see InterviewAgent's TIME_CHECK_UTTERANCE decision turn. `null` until that turn resolves it, including for interviews that never reach the check-in at all. */
  extensionGranted: boolean | null;
  /** When InterviewAgent deterministically injected the final "we're almost out of time" check-in — only asked for interviews where `extensionGranted` is true, once approaching the extended cap (see termination.ts's EXTENDED_SOFT_CAP_MS). `null` until that turn happens. */
  secondTimeCheckAskedAt: Date | null;
  /** Feedback-type interviews only. When FeedbackAgent deterministically injected the guaranteed open-floor closing question (OPEN_FLOOR_UTTERANCE in feedback-agent.ts) — scripted rather than left to the LLM to remember, same rationale as `timeCheckAskedAt`. `null` until that turn happens; once set, the very next interviewer turn is forced to close regardless of what the model returns. */
  openFloorAskedAt: Date | null;
  /** Opaque id a third-party tool passes as the `tracking_id` URL query param on the interview link, to correlate this interview with its own participant record. `null` when the link was opened without that param. Used to call the completion webhook (see notify-completion-webhook.ts) once the interview completes — skipped silently when `null`. */
  trackingId: string | null;
  /** PM-reviewed, PII-redacted copy of `transcript`, produced for the printable interview export (see interview-export-service). Same shape/length/order as `transcript` — only `text` differs per turn. `null` until the PM has saved one. */
  redactedTranscript: TranscriptEntry[] | null;
  /** When the redacted transcript was last saved. `null` until then. */
  redactedAt: Date | null;
  /** `"voice"` for every existing interview and the default. `"text"` for a feedback-type interview taken by typing — those have no `vapiCallId`/`elevenLabsConversationId`/`recordingUrl`. */
  mode: InterviewMode;
  /** Text mode only. The most recent of: the interviewer finishing a reply, the participant sending a message, or a typing signal. Drives the idle nudge and auto-complete. `null` for voice interviews and until the first activity. */
  lastActivityAt: Date | null;
  /** Text mode only. When the scripted "are you still there?" nudge was inserted, so it is sent at most once. `null` until then. */
  idleNudgeSentAt: Date | null;
  /** Set when a participant restarted a started voice interview as a typing interview (the voice segment is discarded). `null` otherwise. */
  switchedToTextAt: Date | null;
  /** Partner studies: the invitation this interview came from. `null` for every other interview. */
  invitationId: string | null;
  /** Partner studies: the prompt, opening line, closing question and timing frozen when the interview started. `null` for every other interview. */
  snapshot: InterviewSnapshot | null;
  /**
   * Front Desk approval of `redactedTranscript` (migration 0034). Read-only
   * here: it can't be set through `InterviewRepository.update`. It changes only
   * through `FdapiRepository.approve`/`withdraw` and the database triggers, so
   * the change feed always records it.
   */
  anonymization: InterviewAnonymization;
}

/** Front Desk approval state of an interview's redacted transcript. */
export interface InterviewAnonymization {
  /** When an admin approved the redacted transcript for Front Desk. `null` means Front Desk may not serve it. */
  approvedAt: Date | null;
  /** Supabase auth user id of the approving admin. */
  approvedBy: string | null;
  /** Content hash of the approved redacted transcript (`sha256:<hex>` over speakers and texts only). */
  version: string | null;
  /** When the approval was withdrawn, by an admin or by an edit to the approved text. Cleared on re-approval. */
  withdrawnAt: Date | null;
  /** "P3": the study-scoped ID Front Desk cites. Assigned at first approval; never changed or reused. */
  publicParticipantId: string | null;
}

export const NO_ANONYMIZATION: InterviewAnonymization = Object.freeze({
  approvedAt: null,
  approvedBy: null,
  version: null,
  withdrawnAt: null,
  publicParticipantId: null,
});

/** One message of an in-progress text interview, stored while the interview runs and deleted once it has been written into `Interview.transcript`. */
export interface InterviewMessage {
  id: string;
  interviewId: string;
  /** 1-based position within the interview. Unique per interview, so concurrent writers cannot both claim the same slot. */
  seq: number;
  speaker: TranscriptEntry["speaker"];
  text: string;
  /** Client-generated id making a retried participant message idempotent. `null` for interviewer messages. */
  clientMessageId: string | null;
  createdAt: Date;
}

export type CallEndCause = "finished" | "interrupted" | "time-limit";

export interface CallEndDetail {
  provider: "elevenlabs" | "vapi";
  /** ElevenLabs: the conversation's status ("done" or "failed"). */
  status?: string | null;
  /** ElevenLabs: its own success verdict ("success" or "failure"). */
  callSuccessful?: string | null;
  /** ElevenLabs: why it closed the call, in its words. */
  terminationReason?: string | null;
  errorType?: string | null;
  errorCode?: number | null;
  errorReason?: string | null;
  /** Vapi: its raw end reason. */
  endedReason?: string | null;
  durationSecs?: number | null;
}
