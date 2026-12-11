import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TranscriptEntry } from "@/domain";
import { InMemoryFdapiRepository } from "@/repositories/in-memory/in-memory-fdapi-repository";
import { InMemoryInterviewRepository } from "@/repositories/in-memory/in-memory-interview-repository";

const mocks = vi.hoisted(() => ({
  requireAdminContext: vi.fn(),
  interviews: null as unknown as InMemoryInterviewRepository,
  fdapi: null as unknown as InMemoryFdapiRepository,
}));

vi.mock("@/pm-auth/require-admin", () => ({ requireAdminContext: mocks.requireAdminContext }));
vi.mock("@/repositories/get-interview-repository", () => ({
  getInterviewRepository: () => mocks.interviews,
}));
vi.mock("@/repositories/get-fdapi-repository", () => ({
  getFdapiRepository: () => mocks.fdapi,
}));

import { DELETE, POST } from "../route";

const STUDY = "study-1";
const REDACTED: TranscriptEntry[] = [
  { speaker: "interviewer", text: "Hi [Participant].", timestampMs: 0 },
  { speaker: "participant", text: "Hello.", timestampMs: 1000 },
];

const ADMIN = {
  ok: true,
  ctx: { userId: "admin-user", email: "a@b.co", role: "admin", grantedStudyIds: [] },
};

async function completedInterview(studyId = STUDY) {
  const interview = await mocks.interviews.create({
    studyId,
    firstName: "Sam",
    email: "sam@example.com",
  });
  return mocks.interviews.update(interview.id, {
    status: "completed",
    transcript: REDACTED.map((t) => ({ ...t, text: t.text.replace("[Participant]", "Sam") })),
    redactedTranscript: REDACTED,
  });
}

function post(body: unknown) {
  return new Request("http://localhost/api/x", { method: "POST", body: JSON.stringify(body) });
}

const params = (interviewId: string, id = STUDY) => ({ params: { id, interviewId } });

describe("frontdesk-approval route", () => {
  let version: string;

  beforeEach(async () => {
    vi.resetAllMocks();
    mocks.interviews = new InMemoryInterviewRepository();
    mocks.fdapi = new InMemoryFdapiRepository(mocks.interviews);
    mocks.requireAdminContext.mockResolvedValue(ADMIN);
    version = await mocks.fdapi.transcriptVersion(REDACTED);
  });

  it("is admin only", async () => {
    mocks.requireAdminContext.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    });
    const interview = await completedInterview();

    const responses = await Promise.all([
      POST(post({ expectedVersion: version }), params(interview.id)),
      DELETE(new Request("http://x", { method: "DELETE" }), params(interview.id)),
    ]);

    expect(responses.map((r) => r.status)).toEqual([403, 403]);
    expect(await mocks.fdapi.getHeadSeq(STUDY)).toBe(0);
  });

  describe("POST (approve)", () => {
    it("approves as the signed-in admin and returns the participant ID", async () => {
      const interview = await completedInterview();

      const res = await POST(post({ expectedVersion: version }), params(interview.id));

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ outcome: "approved", participantId: "P1", version });
      const stored = (await mocks.interviews.getById(interview.id))!.anonymization;
      expect(stored.approvedBy).toBe("admin-user");
    });

    it("answers 200 already-approved when approved twice", async () => {
      const interview = await completedInterview();
      await POST(post({ expectedVersion: version }), params(interview.id));
      const res = await POST(post({ expectedVersion: version }), params(interview.id));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ outcome: "already-approved", participantId: "P1" });
    });

    it("answers 409 with the current version when the text changed since review", async () => {
      const interview = await completedInterview();
      const res = await POST(post({ expectedVersion: "sha256:old" }), params(interview.id));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ version });
      expect((await mocks.interviews.getById(interview.id))!.anonymization.approvedAt).toBeNull();
    });

    it("answers 422 for an interview that can't be approved", async () => {
      const pending = await mocks.interviews.create({
        studyId: STUDY,
        firstName: "Sam",
        email: "sam@example.com",
      });
      const res = await POST(post({ expectedVersion: version }), params(pending.id));
      expect(res.status).toBe(422);
    });

    it("answers 400 without an expectedVersion", async () => {
      const interview = await completedInterview();
      for (const body of [{}, { expectedVersion: "" }, { expectedVersion: 7 }]) {
        expect((await POST(post(body), params(interview.id))).status).toBe(400);
      }
      const bad = new Request("http://x", { method: "POST", body: "not json" });
      expect((await POST(bad, params(interview.id))).status).toBe(400);
    });

    it("answers 404 for an unknown interview or one from another study", async () => {
      const other = await completedInterview("study-2");
      expect((await POST(post({ expectedVersion: version }), params("nope"))).status).toBe(404);
      expect((await POST(post({ expectedVersion: version }), params(other.id))).status).toBe(404);
      expect(await mocks.fdapi.getHeadSeq("study-2")).toBe(0);
    });
  });

  describe("DELETE (withdraw)", () => {
    it("withdraws an approved interview", async () => {
      const interview = await completedInterview();
      await POST(post({ expectedVersion: version }), params(interview.id));

      const res = await DELETE(new Request("http://x", { method: "DELETE" }), params(interview.id));

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ outcome: "withdrawn", participantId: "P1" });
      expect((await mocks.fdapi.listEvents(STUDY, 0, 10)).map((e) => e.type)).toEqual([
        "approved",
        "withdrawn",
      ]);
    });

    it("answers 200 not-approved for an interview that isn't approved", async () => {
      const interview = await completedInterview();
      const res = await DELETE(new Request("http://x", { method: "DELETE" }), params(interview.id));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ outcome: "not-approved" });
    });

    it("answers 404 for an interview from another study", async () => {
      const other = await completedInterview("study-2");
      const res = await DELETE(new Request("http://x", { method: "DELETE" }), params(other.id));
      expect(res.status).toBe(404);
    });
  });
});
