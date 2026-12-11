import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, call, type World } from "@/frontdesk-api/__tests__/world";
import { generateFrontDeskKey } from "@/frontdesk-api/api-key";
import { decodeCursor, encodeCursor } from "@/frontdesk-api/tokens";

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

let w: World;

beforeEach(async () => {
  w = holder.world = await buildWorld();
  vi.stubEnv("FRONTDESK_INTERVIEW_BASE_URL", "https://ui.example/");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const study = (o: Parameters<typeof call>[2] = {}) =>
  call(getStudy, w.study.id, { key: w.key, ...o });
const transcripts = (query = "", o: Parameters<typeof call>[2] = {}) =>
  call(getTranscripts, w.study.id, { key: w.key, path: "/transcripts", query, ...o });
const changes = (query = "", o: Parameters<typeof call>[2] = {}) =>
  call(getChanges, w.study.id, { key: w.key, path: "/changes", query, ...o });

describe("authentication, rate limit and scope", () => {
  it("answers 401 for a missing or unknown key, on every endpoint", async () => {
    for (const handler of [getStudy, getTranscripts, getChanges]) {
      for (const key of [null, generateFrontDeskKey(), "not-a-key"]) {
        const res = await call(handler, w.study.id, { key });
        expect(res.status).toBe(401);
        expect(res.headers.get("WWW-Authenticate")).toBe("Bearer");
        expect(await res.json()).toEqual({
          error: { code: "unauthorized", message: "Missing or invalid API key." },
        });
      }
    }
  });

  it("answers 401 for a revoked key", async () => {
    const keys = await w.fdapi.listApiKeys();
    vi.spyOn(w.fdapi, "listApiKeys").mockResolvedValue(
      keys.map((k) => ({ ...k, revokedAt: new Date() })),
    );
    expect((await study()).status).toBe(401);
  });

  it("answers one identical 404 for an unknown, out-of-scope or malformed study", async () => {
    const bodies = [];
    for (const studyId of [
      "5f2de8a6-0000-4b2f-b4d5-50ae1c300a46",
      w.otherStudy.id,
      "not-a-uuid",
      "'; drop",
    ]) {
      for (const handler of [getStudy, getTranscripts, getChanges]) {
        const res = await call(handler, studyId, { key: w.key });
        expect(res.status).toBe(404);
        bodies.push(await res.text());
      }
    }
    expect(new Set(bodies)).toEqual(
      new Set([
        JSON.stringify({ error: { code: "study_not_found", message: "Study not found." } }),
      ]),
    );
  });

  it("answers 429 with Retry-After once the burst of 30 is spent, then refills", async () => {
    for (let i = 0; i < 30; i++) expect((await changes()).status).toBe(200);
    const limited = await changes();
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("1");
    expect((await limited.json()).error.code).toBe("rate_limited");

    w.advance(1000);
    expect((await changes()).status).toBe(200);
  });

  it("turns an unexpected failure into 500, never 404", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(w.fdapi, "isStudyInScope").mockRejectedValue(new Error("db timeout"));
    const res = await changes();
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("internal");
  });

  it("echoes X-Request-Id and never lets responses be cached", async () => {
    const res = await getStudy(
      new Request(`http://ui.test/api/frontdesk/studies/${w.study.id}`, {
        headers: { Authorization: `Bearer ${w.key}`, "X-Request-Id": "fd-req-1" },
      }),
      { params: { studyId: w.study.id } },
    );
    expect(res.headers.get("X-Request-Id")).toBe("fd-req-1");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("GET /studies/{studyId}", () => {
  it("returns the landing-page fields with production interview links", async () => {
    await w.approvedInterview();
    await w.approvedInterview();
    const { interview } = await w.approvedInterview();
    await w.fdapi.withdraw(interview.id);

    const res = await study();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      studyId: w.study.id,
      title: "How PMs use AI",
      researchTopic: "AI in product work",
      status: "open",
      interviewUrls: {
        voice: "https://ui.example/interview/voice-token",
        text: "https://ui.example/interview/text-token",
      },
      approvedTranscriptCount: 2,
    });
  });

  it("still returns the links after the study's link has expired", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 30 * 24 * 3600 * 1000));
    try {
      expect((await (await study()).json()).interviewUrls).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns null interviewUrls when the study is closed, and keeps serving the rest", async () => {
    await w.studies.updateStatus(w.study.id, "closed");
    expect((await (await study()).json()).interviewUrls).toBeNull();
    expect((await transcripts()).status).toBe(200);
    expect((await changes()).status).toBe(200);
  });

  it("returns a null text link for a study without one, and 0 approved", async () => {
    await w.fdapi.grantStudy(w.keyId, w.otherStudy.id);
    const body = await (await call(getStudy, w.otherStudy.id, { key: w.key })).json();
    expect(body.interviewUrls).toEqual({
      voice: "https://ui.example/interview/other-token",
      text: null,
    });
    expect(body.researchTopic).toBeNull();
    expect(body.approvedTranscriptCount).toBe(0);
  });

  it("answers 500 rather than guess the links when FRONTDESK_INTERVIEW_BASE_URL is unset", async () => {
    vi.stubEnv("FRONTDESK_INTERVIEW_BASE_URL", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await study()).status).toBe(500);
  });

  it("answers study_not_found when the study is deleted", async () => {
    await w.studies.delete(w.study.id);
    expect((await study()).status).toBe(404);
  });
});

describe("GET /studies/{studyId}/transcripts", () => {
  it("returns approved transcripts without timestamps, approvedAt to the second", async () => {
    const { participantId, version } = await w.approvedInterview();
    const body = await (await transcripts()).json();
    expect(body).toEqual({
      cursor: encodeCursor(1),
      nextPage: null,
      transcripts: [
        {
          participantId,
          version,
          approvedAt: "2026-12-05T10:00:00Z",
          turns: [
            { speaker: "interviewer", text: "Hi [Participant], what do you use?" },
            { speaker: "participant", text: "I use [Product] daily." },
          ],
        },
      ],
    });
  });

  it("orders by participant ID as a string and pages by keyset", async () => {
    for (let i = 0; i < 11; i++) await w.approvedInterview(`Answer ${i + 1}`);
    const ids: string[] = [];
    let query = "limit=4";
    let cursor: string | undefined;
    for (;;) {
      const body = await (await transcripts(query)).json();
      cursor ??= body.cursor;
      expect(body.cursor).toBe(cursor);
      ids.push(...body.transcripts.map((t: { participantId: string }) => t.participantId));
      if (!body.nextPage) break;
      query = `limit=4&page=${body.nextPage}`;
    }
    expect(ids).toEqual(["P1", "P10", "P11", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9"]);
  });

  it("neither skips nor repeats a transcript when one is withdrawn between pages", async () => {
    const approved = [];
    for (let i = 0; i < 4; i++) approved.push(await w.approvedInterview(`Answer ${i}`));
    const first = await (await transcripts("limit=2")).json();
    expect(first.transcripts.map((t: { participantId: string }) => t.participantId)).toEqual([
      "P1",
      "P2",
    ]);

    await w.fdapi.withdraw(approved[0].interview.id);
    const second = await (await transcripts(`limit=2&page=${first.nextPage}`)).json();
    expect(second.transcripts.map((t: { participantId: string }) => t.participantId)).toEqual([
      "P3",
      "P4",
    ]);
    expect(second.nextPage).toBeNull();

    // The withdrawal comes after the first page's cursor, so /changes reports it.
    const feed = await (await changes(`cursor=${first.cursor}`)).json();
    expect(feed.changes).toEqual([
      { participantId: "P1", type: "withdrawn", at: "2026-12-05T10:00:00Z" },
    ]);
  });

  it("reads the cursor before the rows", async () => {
    await w.approvedInterview();
    const order: string[] = [];
    const head = w.fdapi.getHeadSeq.bind(w.fdapi);
    const list = w.fdapi.listApproved.bind(w.fdapi);
    vi.spyOn(w.fdapi, "getHeadSeq").mockImplementation(async (s) => (order.push("head"), head(s)));
    vi.spyOn(w.fdapi, "listApproved").mockImplementation(
      async (s, o) => (order.push("rows"), list(s, o)),
    );
    await transcripts();
    expect(order).toEqual(["head", "rows"]);
  });

  it("never asks the database for more than 1,000 rows, Supabase's cap", async () => {
    for (let i = 0; i < 3; i++) await w.approvedInterview(`t${i}`);
    const limits: number[] = [];
    const manifest = w.fdapi.listManifest.bind(w.fdapi);
    vi.spyOn(w.fdapi, "listManifest").mockImplementation(async (s, o) => {
      limits.push(o?.limit ?? Infinity);
      return manifest(s, o);
    });
    const body = await (await transcripts("view=manifest&limit=1000")).json();
    expect(body.transcripts).toHaveLength(3);
    expect(Math.max(...limits)).toBeLessThanOrEqual(1000);

    // A full last page still finds out there's nothing after it.
    const exact = await (await transcripts("view=manifest&limit=3")).json();
    expect(exact.nextPage).toBeNull();
  });

  it("returns the manifest without turns", async () => {
    const a = await w.approvedInterview();
    const b = await w.approvedInterview("Other text");
    const body = await (await transcripts("view=manifest")).json();
    expect(body).toEqual({
      cursor: encodeCursor(2),
      nextPage: null,
      transcripts: [
        { participantId: a.participantId, version: a.version, approvedAt: "2026-12-05T10:00:00Z" },
        { participantId: b.participantId, version: b.version, approvedAt: "2026-12-05T10:00:00Z" },
      ],
    });
  });

  it("returns only the requested IDs, silently leaving out unknown and withdrawn ones", async () => {
    await w.approvedInterview();
    const withdrawn = await w.approvedInterview("x");
    await w.approvedInterview("y");
    await w.fdapi.withdraw(withdrawn.interview.id);

    const body = await (await transcripts("ids=P3,P2,P99,P3")).json();
    expect(body.nextPage).toBeNull();
    expect(body.transcripts.map((t: { participantId: string }) => t.participantId)).toEqual(["P3"]);
    expect((await (await transcripts("ids=P99")).json()).transcripts).toEqual([]);
  });

  it("audits the versions sent with text, but not the manifest", async () => {
    const a = await w.approvedInterview();
    await transcripts();
    await transcripts("ids=P1");
    await transcripts("view=manifest");
    expect(w.fdapi.accessLog.map((e) => [e.endpoint, e.keyId, e.studyId, e.versions])).toEqual([
      ["transcripts", w.keyId, w.study.id, [{ participantId: "P1", version: a.version }]],
      ["transcripts?ids", w.keyId, w.study.id, [{ participantId: "P1", version: a.version }]],
    ]);
  });

  it("answers 400 for malformed input", async () => {
    const ids51 = Array.from({ length: 51 }, (_, i) => `P${i + 1}`).join(",");
    for (const query of [
      "limit=0",
      "limit=51",
      "limit=abc",
      "view=manifest&limit=1001",
      "view=full",
      "page=garbage",
      `page=${encodeCursor(3)}`,
      "ids=",
      "ids=1,2",
      "ids=P1,,P2",
      `ids=${ids51}`,
      "ids=P1&view=manifest",
      "ids=P1&limit=5",
    ]) {
      const res = await transcripts(query);
      expect(res.status, query).toBe(400);
      expect((await res.json()).error.code).toBe("invalid_request");
    }
  });
});

describe("GET /studies/{studyId}/changes", () => {
  it("reports every approval and withdrawal in order, withdrawals without a version", async () => {
    const a = await w.approvedInterview();
    w.advance(5000);
    await w.fdapi.withdraw(a.interview.id);
    w.advance(5000);
    await w.fdapi.approve(a.interview.id, "admin", a.version);

    const body = await (await changes()).json();
    expect(body).toEqual({
      cursor: encodeCursor(3),
      hasMore: false,
      changes: [
        { participantId: "P1", type: "approved", version: a.version, at: "2026-12-05T10:00:00Z" },
        { participantId: "P1", type: "withdrawn", at: "2026-12-05T10:00:05Z" },
        { participantId: "P1", type: "approved", version: a.version, at: "2026-12-05T10:00:10Z" },
      ],
    });
  });

  it("returns an empty list and the same cursor when nothing is new", async () => {
    expect(await (await changes()).json()).toEqual({
      cursor: encodeCursor(0),
      hasMore: false,
      changes: [],
    });
    await w.approvedInterview();
    const cursor = (await (await changes()).json()).cursor;
    expect(await (await changes(`cursor=${cursor}`)).json()).toEqual({
      cursor,
      hasMore: false,
      changes: [],
    });
  });

  it("pages with hasMore until the feed is read", async () => {
    for (let i = 0; i < 5; i++) await w.approvedInterview(`t${i}`);
    const first = await (await changes("limit=2")).json();
    expect([first.changes.length, first.hasMore, decodeCursor(first.cursor)]).toEqual([2, true, 2]);
    const second = await (await changes(`limit=2&cursor=${first.cursor}`)).json();
    const third = await (await changes(`limit=2&cursor=${second.cursor}`)).json();
    expect([third.changes.length, third.hasMore, decodeCursor(third.cursor)]).toEqual([
      1,
      false,
      5,
    ]);
  });

  it("reports a deleted interview as withdrawn", async () => {
    const a = await w.approvedInterview();
    await w.interviews.delete(a.interview.id);
    const body = await (await changes(`cursor=${encodeCursor(1)}`)).json();
    expect(body.changes).toEqual([
      { participantId: "P1", type: "withdrawn", at: "2026-12-05T10:00:00Z" },
    ]);
    expect((await (await transcripts()).json()).transcripts).toEqual([]);
  });

  it("answers 400 for a malformed cursor or limit", async () => {
    for (const query of [
      "cursor=",
      "cursor=abc",
      "cursor=eyJ2IjoyLCJzZXEiOjF9",
      "limit=501",
      "limit=-1",
    ]) {
      expect((await changes(query)).status, query).toBe(400);
    }
  });
});
