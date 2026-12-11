import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { frontDeskOpenApi, schemaProblems } from "@/frontdesk-api/__tests__/openapi-schema";
import { buildWorld, call, type World } from "@/frontdesk-api/__tests__/world";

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
 * Every kind of response the real routes give is checked against
 * src/frontdesk-api/openapi.yaml, the file handed to the Front Desk team.
 */

let w: World;

beforeEach(async () => {
  w = holder.world = await buildWorld();
  vi.stubEnv("FRONTDESK_INTERVIEW_BASE_URL", "https://ui.example");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function expectBody(response: Response, status: number, schema: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("X-Request-Id")).toBeTruthy();
  const body = await response.json();
  expect(schemaProblems(schema, body)).toEqual([]);
  return body;
}

describe("the published schemas match the routes", () => {
  it("describes the study, open and closed", async () => {
    await w.approvedInterview();
    await expectBody(await call(getStudy, w.study.id, { key: w.key }), 200, "Study");
    await w.studies.updateStatus(w.study.id, "closed");
    const closed = await expectBody(await call(getStudy, w.study.id, { key: w.key }), 200, "Study");
    expect(closed.interviewUrls).toBeNull();
  });

  it("describes every transcripts view", async () => {
    for (let i = 0; i < 3; i++) await w.approvedInterview(`t${i}`);
    const t = (query: string) =>
      call(getTranscripts, w.study.id, { key: w.key, path: "/transcripts", query });

    const page = await expectBody(await t("limit=2"), 200, "Transcripts");
    await expectBody(await t(`limit=2&page=${page.nextPage}`), 200, "Transcripts");
    await expectBody(await t("ids=P1,P3"), 200, "Transcripts");
    await expectBody(await t("view=manifest"), 200, "Manifest");
    expect(schemaProblems("Transcripts", await (await t("view=manifest")).json())).not.toEqual([]);
  });

  it("describes the change feed, with both event types", async () => {
    const a = await w.approvedInterview();
    await w.fdapi.withdraw(a.interview.id);
    const body = await expectBody(
      await call(getChanges, w.study.id, { key: w.key, path: "/changes" }),
      200,
      "Changes",
    );
    expect(body.changes.map((c: { type: string }) => c.type)).toEqual(["approved", "withdrawn"]);
  });

  it("describes every error", async () => {
    await expectBody(await call(getStudy, w.study.id, { key: null }), 401, "Error");
    await expectBody(await call(getStudy, w.otherStudy.id, { key: w.key }), 404, "Error");
    await expectBody(
      await call(getChanges, w.study.id, { key: w.key, path: "/changes", query: "cursor=x" }),
      400,
      "Error",
    );
    vi.stubEnv("FRONTDESK_INTERVIEW_BASE_URL", "");
    await expectBody(await call(getStudy, w.study.id, { key: w.key }), 500, "Error");
    for (let i = 0; i < 30; i++)
      await call(getChanges, w.study.id, { key: w.key, path: "/changes" });
    await expectBody(
      await call(getChanges, w.study.id, { key: w.key, path: "/changes" }),
      429,
      "Error",
    );
  });

  it("lists exactly the routes that exist, each with its error responses", () => {
    expect(Object.keys(frontDeskOpenApi.paths).sort()).toEqual([
      "/studies/{studyId}",
      "/studies/{studyId}/changes",
      "/studies/{studyId}/transcripts",
    ]);
    for (const [path, item] of Object.entries(frontDeskOpenApi.paths)) {
      expect(Object.keys(item), path).toEqual(["get"]);
      for (const status of ["200", "401", "404", "429", "500"]) {
        expect(item.get.responses, `${path} ${status}`).toHaveProperty(status);
      }
    }
  });
});
