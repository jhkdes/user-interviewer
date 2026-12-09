import type {
  DetectProperNounsInput,
  DetectProperNounsOutput,
  GenerateDraftPreInterviewQuestionsInput,
  GenerateDraftPreInterviewQuestionsOutput,
  GenerateFeedbackStudyReportInput,
  GenerateFeedbackStudyReportOutput,
  GenerateFeedbackSummaryInput,
  GenerateFeedbackSummaryOutput,
  GenerateInterviewerTurnInput,
  GenerateInterviewerTurnOutput,
  GenerateStudyReportInput,
  GenerateStudyReportOutput,
  GenerateSummaryInput,
  GenerateSummaryOutput,
  InterviewerTurnStreamEvent,
  LLMProviderAdapter,
} from "./types";

export interface ScriptedInterviewerTurnStream {
  textChunks: string[];
  shouldEndInterview: boolean;
  participantRequestedEnd?: boolean;
}

/**
 * Scriptable LLMProviderAdapter for tests. Queue up canned responses, then
 * assert on `calls` to check what the code under test actually sent.
 * Exported for use by every module that depends on LLMProviderAdapter
 * (Interview Agent, Summary Service, Study Report Service) so their tests
 * never make a real network call.
 */
export class FakeLLMProvider implements LLMProviderAdapter {
  readonly calls: {
    generateInterviewerTurn: GenerateInterviewerTurnInput[];
    generateInterviewerTurnStreaming: GenerateInterviewerTurnInput[];
    generateSummary: GenerateSummaryInput[];
    generateFeedbackSummary: GenerateFeedbackSummaryInput[];
    generateStudyReport: GenerateStudyReportInput[];
    generateFeedbackStudyReport: GenerateFeedbackStudyReportInput[];
    draftPreInterviewQuestions: GenerateDraftPreInterviewQuestionsInput[];
    detectProperNouns: DetectProperNounsInput[];
  } = {
    generateInterviewerTurn: [],
    generateInterviewerTurnStreaming: [],
    generateSummary: [],
    generateFeedbackSummary: [],
    generateStudyReport: [],
    generateFeedbackStudyReport: [],
    draftPreInterviewQuestions: [],
    detectProperNouns: [],
  };

  private interviewerTurnQueue: GenerateInterviewerTurnOutput[] = [];
  private interviewerTurnStreamQueue: ScriptedInterviewerTurnStream[] = [];
  private summaryResult: GenerateSummaryOutput | null = null;
  private feedbackSummaryResult: GenerateFeedbackSummaryOutput | null = null;
  private studyReportResult: GenerateStudyReportOutput | null = null;
  private feedbackStudyReportResult: GenerateFeedbackStudyReportOutput | null = null;
  private draftPreInterviewQuestionsResult: GenerateDraftPreInterviewQuestionsOutput | null = null;
  private properNounsResult: DetectProperNounsOutput | null = null;

  scriptProperNouns(result: DetectProperNounsOutput): void {
    this.properNounsResult = result;
  }

  /** Queues the responses returned by successive `generateInterviewerTurn` calls, in order. */
  scriptInterviewerTurns(turns: GenerateInterviewerTurnOutput[]): void {
    this.interviewerTurnQueue = [...turns];
  }

  /** Queues the responses returned by successive `generateInterviewerTurnStreaming` calls, in order — each entry's `textChunks` are yielded as successive text-delta events, then a `done` event. */
  scriptInterviewerTurnStreams(turns: ScriptedInterviewerTurnStream[]): void {
    this.interviewerTurnStreamQueue = [...turns];
  }

  scriptSummary(result: GenerateSummaryOutput): void {
    this.summaryResult = result;
  }

  scriptFeedbackSummary(result: GenerateFeedbackSummaryOutput): void {
    this.feedbackSummaryResult = result;
  }

  scriptStudyReport(result: GenerateStudyReportOutput): void {
    this.studyReportResult = result;
  }

  scriptFeedbackStudyReport(result: GenerateFeedbackStudyReportOutput): void {
    this.feedbackStudyReportResult = result;
  }

  scriptDraftPreInterviewQuestions(result: GenerateDraftPreInterviewQuestionsOutput): void {
    this.draftPreInterviewQuestionsResult = result;
  }

  async generateInterviewerTurn(
    input: GenerateInterviewerTurnInput,
  ): Promise<GenerateInterviewerTurnOutput> {
    // Snapshot rather than store the reference: callers commonly keep mutating
    // a `conversationHistory` array (e.g. pushing each new turn) after the
    // call returns. Without cloning, every recorded call would end up
    // pointing at the same, later-fully-grown array.
    this.calls.generateInterviewerTurn.push(structuredClone(input));
    const next = this.interviewerTurnQueue.shift();
    if (!next) {
      throw new Error(
        "FakeLLMProvider: no scripted interviewer turn left — call scriptInterviewerTurns() with enough turns for this test",
      );
    }
    return next;
  }

  async *generateInterviewerTurnStreaming(
    input: GenerateInterviewerTurnInput,
  ): AsyncGenerator<InterviewerTurnStreamEvent, void, unknown> {
    this.calls.generateInterviewerTurnStreaming.push(structuredClone(input));
    const next = this.interviewerTurnStreamQueue.shift();
    if (!next) {
      throw new Error(
        "FakeLLMProvider: no scripted interviewer turn stream left — call scriptInterviewerTurnStreams() with enough turns for this test",
      );
    }
    for (const text of next.textChunks) {
      yield { type: "text-delta", text };
    }
    yield {
      type: "done",
      utterance: next.textChunks.join(""),
      shouldEndInterview: next.shouldEndInterview,
      participantRequestedEnd: next.participantRequestedEnd ?? false,
    };
  }

  async generateSummary(input: GenerateSummaryInput): Promise<GenerateSummaryOutput> {
    this.calls.generateSummary.push(structuredClone(input));
    if (!this.summaryResult) {
      throw new Error("FakeLLMProvider: no scripted summary — call scriptSummary() first");
    }
    return this.summaryResult;
  }

  async generateFeedbackSummary(
    input: GenerateFeedbackSummaryInput,
  ): Promise<GenerateFeedbackSummaryOutput> {
    this.calls.generateFeedbackSummary.push(structuredClone(input));
    if (!this.feedbackSummaryResult) {
      throw new Error(
        "FakeLLMProvider: no scripted feedback summary — call scriptFeedbackSummary() first",
      );
    }
    return this.feedbackSummaryResult;
  }

  async generateStudyReport(input: GenerateStudyReportInput): Promise<GenerateStudyReportOutput> {
    this.calls.generateStudyReport.push(structuredClone(input));
    if (!this.studyReportResult) {
      throw new Error("FakeLLMProvider: no scripted study report — call scriptStudyReport() first");
    }
    return this.studyReportResult;
  }

  async generateFeedbackStudyReport(
    input: GenerateFeedbackStudyReportInput,
  ): Promise<GenerateFeedbackStudyReportOutput> {
    this.calls.generateFeedbackStudyReport.push(structuredClone(input));
    if (!this.feedbackStudyReportResult) {
      throw new Error(
        "FakeLLMProvider: no scripted feedback study report — call scriptFeedbackStudyReport() first",
      );
    }
    return this.feedbackStudyReportResult;
  }

  async draftPreInterviewQuestions(
    input: GenerateDraftPreInterviewQuestionsInput,
  ): Promise<GenerateDraftPreInterviewQuestionsOutput> {
    this.calls.draftPreInterviewQuestions.push(structuredClone(input));
    if (!this.draftPreInterviewQuestionsResult) {
      throw new Error(
        "FakeLLMProvider: no scripted draft pre-interview questions — call scriptDraftPreInterviewQuestions() first",
      );
    }
    return this.draftPreInterviewQuestionsResult;
  }

  async detectProperNouns(input: DetectProperNounsInput): Promise<DetectProperNounsOutput> {
    this.calls.detectProperNouns.push(structuredClone(input));
    if (!this.properNounsResult) {
      throw new Error("FakeLLMProvider: no scripted proper nouns — call scriptProperNouns() first");
    }
    return this.properNounsResult;
  }
}
