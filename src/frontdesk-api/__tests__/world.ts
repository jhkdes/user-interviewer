import type { TranscriptEntry } from "@/domain";
import { InMemoryFdapiRepository } from "@/repositories/in-memory/in-memory-fdapi-repository";
import { InMemoryInterviewRepository } from "@/repositories/in-memory/in-memory-interview-repository";
import { InMemoryStudyRepository } from "@/repositories/in-memory/in-memory-study-repository";
import { generateFrontDeskKey, hashApiKey } from "../api-key";

/** Personal data every test interview carries, none of which may ever reach Front Desk. */
export const PII = {
  firstName: "Zelda",
  email: "zelda.private@example.com",
  roleDescription: "Secret Role Title",
  trackingId: "trk_private_123",
  recordingUrl: "https://recordings.example/private.mp3",
  vapiCallId: "vapi_call_private",
  elevenLabsConversationId: "el_conv_private",
  screenerAnswer: "Private screener answer",
  rawOnlyText: "my employer is Hyrule Corp",
};

/**
 * An in-memory interviewer app for the Front Desk API tests: one study (with
 * a voice and a text link), a key scoped to it, and helpers to approve
 * interviews. The clock is fixed and can be moved.
 */
export async function buildWorld() {
  let clock = new Date("2026-12-05T10:00:00.123Z");
  const now = () => new Date(clock);
  const interviews = new InMemoryInterviewRepository();
  const fdapi = new InMemoryFdapiRepository(interviews, now);
  const studies = new InMemoryStudyRepository();

  const study = await studies.create({
    title: "How PMs use AI",
    description: "Private study description",
    type: "discovery",
    researchTopic: "AI in product work",
    feedbackQuestions: [],
    preInterviewQuestions: [],
    linkToken: "voice-token",
    textLinkToken: "text-token",
  });
  const otherStudy = await studies.create({
    title: "Other",
    description: "D",
    type: "feedback",
    feedbackQuestions: ["Q"],
    preInterviewQuestions: [],
    linkToken: "other-token",
  });

  const key = generateFrontDeskKey();
  const keyRecord = await fdapi.createApiKey("front-desk", hashApiKey(key));
  await fdapi.grantStudy(keyRecord.id, study.id);

  /** Creates a completed interview with personal data everywhere, and approves it. */
  async function approvedInterview(redactedText = "I use [Product] daily.", studyId = study.id) {
    const created = await interviews.create({
      studyId,
      firstName: PII.firstName,
      email: PII.email,
      roleDescription: PII.roleDescription,
      trackingId: PII.trackingId,
      screenerAnswers: { q1: PII.screenerAnswer },
    });
    const redacted: TranscriptEntry[] = [
      { speaker: "interviewer", text: "Hi [Participant], what do you use?", timestampMs: 0 },
      { speaker: "participant", text: redactedText, timestampMs: 4321 },
    ];
    const interview = await interviews.update(created.id, {
      status: "completed",
      recordingUrl: PII.recordingUrl,
      vapiCallId: PII.vapiCallId,
      elevenLabsConversationId: PII.elevenLabsConversationId,
      transcript: [
        { speaker: "interviewer", text: `Hi ${PII.firstName}, what do you use?`, timestampMs: 0 },
        { speaker: "participant", text: PII.rawOnlyText, timestampMs: 4321 },
      ],
      redactedTranscript: redacted,
    });
    const version = await fdapi.transcriptVersion(redacted);
    const result = await fdapi.approve(interview.id, "admin-user", version);
    if (result.outcome !== "approved") throw new Error(`approve failed: ${result.outcome}`);
    return { interview, participantId: result.participantId, version };
  }

  return {
    interviews,
    fdapi,
    studies,
    study,
    otherStudy,
    key,
    keyId: keyRecord.id,
    approvedInterview,
    advance(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

export type World = Awaited<ReturnType<typeof buildWorld>>;

type Handler = (request: Request, route: { params: { studyId: string } }) => Promise<Response>;

/** Calls a route handler as Next.js would. */
export function call(
  handler: Handler,
  studyId: string,
  options: { key?: string | null; query?: string; path?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (options.key !== null && options.key !== undefined)
    headers.Authorization = `Bearer ${options.key}`;
  const url = `http://ui.test/api/frontdesk/studies/${studyId}${options.path ?? ""}${options.query ? `?${options.query}` : ""}`;
  return handler(new Request(url, { headers }), { params: { studyId } });
}
