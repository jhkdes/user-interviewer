import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeLLMProvider } from "@/llm";
import { InMemoryInterviewRepository } from "@/repositories/in-memory/in-memory-interview-repository";
import { InMemoryProperNounRepository } from "@/repositories/in-memory/in-memory-proper-noun-repository";

const mocks = vi.hoisted(() => ({
  requireAdminContext: vi.fn(),
  interviews: null as unknown as InMemoryInterviewRepository,
  properNouns: null as unknown as InMemoryProperNounRepository,
  llm: null as unknown as FakeLLMProvider,
}));

vi.mock("@/pm-auth/require-admin", () => ({ requireAdminContext: mocks.requireAdminContext }));
vi.mock("@/repositories/get-interview-repository", () => ({
  getInterviewRepository: () => mocks.interviews,
}));
vi.mock("@/repositories/get-proper-noun-repository", () => ({
  getProperNounRepository: () => mocks.properNouns,
}));
vi.mock("@/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/llm")>()),
  getLLMProvider: () => mocks.llm,
}));

import { GET } from "../route";

const STUDY = "study-1";
const get = (interviewId: string, id = STUDY) =>
  GET(new Request("http://x"), { params: { id, interviewId } });

async function interview(status: "completed" | "in-progress" = "completed", studyId = STUDY) {
  const created = await mocks.interviews.create({
    studyId,
    firstName: "Jae",
    email: "j@example.com",
  });
  return mocks.interviews.update(created.id, {
    status,
    transcript: [
      { speaker: "interviewer", text: "Hi jay.", timestampMs: 0 },
      { speaker: "participant", text: "Hello.", timestampMs: 1 },
    ],
  });
}

describe("GET proper-nouns", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.interviews = new InMemoryInterviewRepository();
    mocks.properNouns = new InMemoryProperNounRepository();
    mocks.llm = new FakeLLMProvider();
    mocks.llm.scriptProperNouns({ properNouns: [{ text: "jay", kind: "person" }] });
    mocks.requireAdminContext.mockResolvedValue({ ok: true, ctx: { userId: "admin" } });
  });

  it("detects once, saves, and returns only the turns that contain a noun", async () => {
    const { id } = await interview();

    const first = await get(id);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      nouns: [{ text: "jay", kind: "person" }],
      originalTexts: ["Hi jay.", null],
    });

    await get(id);
    expect(mocks.llm.calls.detectProperNouns).toHaveLength(1);
    expect(await mocks.properNouns.get(id)).toEqual([{ text: "jay", kind: "person" }]);
  });

  it("doesn't save the result for an interview that isn't completed", async () => {
    const { id } = await interview("in-progress");
    expect((await get(id)).status).toBe(200);
    expect(await mocks.properNouns.get(id)).toBeNull();
  });

  it("answers 502 when detection fails", async () => {
    const { id } = await interview();
    mocks.llm = new FakeLLMProvider(); // nothing scripted: throws
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await get(id)).status).toBe(502);
  });

  it("is admin only and scoped to the study", async () => {
    const { id } = await interview("completed", "study-2");
    expect((await get(id)).status).toBe(404);

    mocks.requireAdminContext.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    });
    expect((await get(id, "study-2")).status).toBe(403);
    expect(mocks.llm.calls.detectProperNouns).toHaveLength(0);
  });
});
