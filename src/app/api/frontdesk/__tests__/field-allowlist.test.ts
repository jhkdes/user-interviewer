import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, call, PII, type World } from "@/frontdesk-api/__tests__/world";

const holder = vi.hoisted(() => ({ world: null as unknown as World }));
vi.mock("@/repositories/get-fdapi-repository", () => ({
  getFdapiRepository: () => holder.world.fdapi,
}));
vi.mock("@/repositories/get-study-repository", () => ({
  getStudyRepository: () => holder.world.studies,
}));

import { GET as getChanges } from "../studies/[studyId]/changes/route";
import { GET as getStudy } from "../studies/[studyId]/route";
import { GET as getTranscripts } from "../studies/[studyId]/transcripts/route";

/**
 * Front Desk must never receive participant names, email addresses, roles,
 * screener answers, recordings, provider IDs, real interview IDs, raw
 * transcript text or timestamps. Every response is built from explicit
 * fields; this test pins that down by sending every endpoint interviews full
 * of personal data and searching the raw responses for any of it.
 */

const FORBIDDEN_KEYS = [
  "first_name",
  "firstName",
  "email",
  "role_description",
  "roleDescription",
  "screener_answers",
  "screenerAnswers",
  "recording_url",
  "recordingUrl",
  "vapi_call_id",
  "vapiCallId",
  "eleven_labs_conversation_id",
  "elevenLabsConversationId",
  "tracking_id",
  "trackingId",
  "interviewId",
  "interview_id",
  "timestampMs",
  "transcript",
  "redactedTranscript",
  "approvedBy",
  "approved_by",
  "startedAt",
  "completedAt",
  "createdAt",
  "duration",
  "description",
  "linkToken",
];

let w: World;

beforeEach(async () => {
  w = holder.world = await buildWorld();
  vi.stubEnv("FRONTDESK_INTERVIEW_BASE_URL", "https://ui.example");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function keysIn(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysIn(v, into));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      into.add(k);
      keysIn(v, into);
    }
  }
  return into;
}

describe("Front Desk API responses", () => {
  it("never contain personal data, internal IDs or raw text", async () => {
    const approved = [await w.approvedInterview(), await w.approvedInterview("Second")];
    await w.fdapi.withdraw(approved[1].interview.id);
    await w.fdapi.approve(approved[1].interview.id, "admin-user", approved[1].version);

    const responses = await Promise.all([
      call(getStudy, w.study.id, { key: w.key }),
      call(getTranscripts, w.study.id, { key: w.key, path: "/transcripts" }),
      call(getTranscripts, w.study.id, {
        key: w.key,
        path: "/transcripts",
        query: "view=manifest",
      }),
      call(getTranscripts, w.study.id, { key: w.key, path: "/transcripts", query: "ids=P1,P2" }),
      call(getTranscripts, w.study.id, { key: w.key, path: "/transcripts", query: "limit=1" }),
      call(getChanges, w.study.id, { key: w.key, path: "/changes" }),
    ]);

    const forbiddenValues = [
      ...Object.values(PII),
      ...approved.map((a) => a.interview.id),
      "admin-user",
      "Private study description",
    ];

    for (const response of responses) {
      expect(response.status).toBe(200);
      const raw = await response.text();
      for (const value of forbiddenValues) expect(raw, value).not.toContain(value);
      const keys = keysIn(JSON.parse(raw));
      for (const key of FORBIDDEN_KEYS) expect(keys.has(key), key).toBe(false);
    }
  });
});
