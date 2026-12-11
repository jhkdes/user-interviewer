import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { runFdapiRepositoryContractTests } from "../../contract-tests/fdapi-repository.contract";
import { InMemoryFdapiRepository } from "../in-memory-fdapi-repository";
import { InMemoryInterviewRepository } from "../in-memory-interview-repository";

runFdapiRepositoryContractTests(async () => {
  const interviews = new InMemoryInterviewRepository();
  return {
    repo: new InMemoryFdapiRepository(interviews),
    interviews,
    studyId: randomUUID(),
    otherStudyId: randomUUID(),
  };
});

describe("InMemoryFdapiRepository rate limit refill", () => {
  it("refills at 2 tokens a second, up to the burst of 30", async () => {
    let now = new Date("2026-12-08T10:00:00Z");
    const repo = new InMemoryFdapiRepository(new InMemoryInterviewRepository(), () => now);
    const key = await repo.createApiKey("k", "h");

    for (let i = 0; i < 30; i++) await repo.takeRateLimitToken(key.id);
    expect(await repo.takeRateLimitToken(key.id)).toBe(1);

    now = new Date(now.getTime() + 3000);
    for (let i = 0; i < 6; i++) expect(await repo.takeRateLimitToken(key.id)).toBe(0);
    expect(await repo.takeRateLimitToken(key.id)).toBeGreaterThanOrEqual(1);

    now = new Date(now.getTime() + 3_600_000);
    for (let i = 0; i < 30; i++) expect(await repo.takeRateLimitToken(key.id)).toBe(0);
    expect(await repo.takeRateLimitToken(key.id)).toBeGreaterThanOrEqual(1);
  });
});
