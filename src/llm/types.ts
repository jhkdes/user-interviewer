import type { StudyReportTheme } from "@/domain";

export interface InterviewTurn {
  speaker: "interviewer" | "participant";
  text: string;
}

export interface GenerateInterviewerTurnInput {
  systemPrompt: string;
  conversationHistory: InterviewTurn[];
}

export interface GenerateInterviewerTurnOutput {
  utterance: string;
  /**
   * The model's own self-assessment that it has surfaced sufficient,
   * concrete pain points and the interview can wrap up. This is a signal,
   * not a command — the Interview Agent (M3) combines it with pure
   * heuristics (minimum depth, the hard 15-minute cap) before actually
   * ending a session.
   */
  shouldEndInterview: boolean;
  /**
   * The model's signal that the participant explicitly asked to end the
   * interview now (as opposed to shouldEndInterview's "sufficient depth
   * reached" signal) — see termination.ts's `participantRequestedEnd`,
   * which honors this immediately, bypassing the minimum-depth guardrail
   * that otherwise gates shouldEndInterview. Optional/defaults to `false`
   * so existing FakeLLMProvider-scripted test fixtures don't all need
   * updating — real Claude responses always include it (schema-enforced).
   */
  participantRequestedEnd?: boolean;
}

/**
 * Streaming counterpart to `GenerateInterviewerTurnOutput` — text arrives
 * incrementally as `text-delta` events (forwarded live to the voice
 * platform), and the decision flags only resolve once the underlying
 * provider call is fully done, in a single terminal `done` event.
 */
export type InterviewerTurnStreamEvent =
  | { type: "text-delta"; text: string }
  | {
      type: "done";
      utterance: string;
      shouldEndInterview: boolean;
      participantRequestedEnd: boolean;
    };

export interface GenerateSummaryInput {
  transcript: InterviewTurn[];
}

export interface GenerateSummaryOutput {
  painPoints: string[];
  notableQuotes: string[];
  takeaways: string[];
  /**
   * A short job title for the participant (e.g. "Product Manager"),
   * distilled from their answer to the interview's opening question (M13
   * dropped this from the intake form — it's asked conversationally
   * instead). `null` if they never clearly stated a role — this must never
   * be invented/inferred.
   */
  roleDescription: string | null;
}

export interface GenerateFeedbackSummaryInput {
  transcript: InterviewTurn[];
}

export interface GenerateFeedbackSummaryOutput {
  liked: string[];
  disliked: string[];
  suggestions: string[];
}

export interface StudyReportInterviewInput {
  interviewId: string;
  transcript: InterviewTurn[];
  /**
   * roleDescription is excluded — it's persisted on `Interview`, not
   * `Summary`, and isn't part of the cross-participant theme extraction this
   * feeds into (see `formatStudyReportInterviews`).
   */
  summary: Omit<GenerateSummaryOutput, "roleDescription">;
}

export interface GenerateStudyReportInput {
  interviews: StudyReportInterviewInput[];
}

export interface GenerateStudyReportOutput {
  themes: StudyReportTheme[];
}

export interface FeedbackStudyReportInterviewInput {
  interviewId: string;
  transcript: InterviewTurn[];
  summary: GenerateFeedbackSummaryOutput;
}

export interface GenerateFeedbackStudyReportInput {
  interviews: FeedbackStudyReportInterviewInput[];
}

export interface GenerateFeedbackStudyReportOutput {
  whatWorkedWell: StudyReportTheme[];
  whatCouldBeImproved: StudyReportTheme[];
  topicsForFuture: StudyReportTheme[];
  otherInsights: StudyReportTheme[];
}

export interface GenerateDraftPreInterviewQuestionsInput {
  title: string;
  description: string;
}

export interface DraftedPreInterviewQuestion {
  label: string;
  type: "single" | "multi";
  options: string[];
  allowOther: boolean;
}

export interface GenerateDraftPreInterviewQuestionsOutput {
  questions: DraftedPreInterviewQuestion[];
}

export interface DetectProperNounsInput {
  transcript: InterviewTurn[];
}

export interface DetectProperNounsOutput {
  /** Each distinct spelling once, exactly as it appears in the transcript. */
  properNouns: Array<{ text: string; kind: "person" | "company" | "product" | "other" }>;
}

/**
 * The one interface every interviewing-intelligence call site (Interview
 * Agent, Summary Service, Study Report Service) depends on. Concrete
 * providers (Claude, and whatever comes next) live behind this — see
 * `get-llm-provider.ts` for how the active provider is selected via config.
 */
export interface LLMProviderAdapter {
  generateInterviewerTurn(
    input: GenerateInterviewerTurnInput,
  ): Promise<GenerateInterviewerTurnOutput>;
  /** Streaming counterpart used by the ElevenLabs voice-session path — see `InterviewerTurnStreamEvent`. */
  generateInterviewerTurnStreaming(
    input: GenerateInterviewerTurnInput,
  ): AsyncGenerator<InterviewerTurnStreamEvent, void, unknown>;
  generateSummary(input: GenerateSummaryInput): Promise<GenerateSummaryOutput>;
  generateFeedbackSummary(
    input: GenerateFeedbackSummaryInput,
  ): Promise<GenerateFeedbackSummaryOutput>;
  generateStudyReport(input: GenerateStudyReportInput): Promise<GenerateStudyReportOutput>;
  generateFeedbackStudyReport(
    input: GenerateFeedbackStudyReportInput,
  ): Promise<GenerateFeedbackStudyReportOutput>;
  draftPreInterviewQuestions(
    input: GenerateDraftPreInterviewQuestionsInput,
  ): Promise<GenerateDraftPreInterviewQuestionsOutput>;
  /** Lists the proper nouns in a transcript, for the redaction review screens. */
  detectProperNouns(input: DetectProperNounsInput): Promise<DetectProperNounsOutput>;
}
