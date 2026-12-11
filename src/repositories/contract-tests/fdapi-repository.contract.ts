import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Interview, TranscriptEntry } from "@/domain";
import type { FdapiRepository } from "../fdapi-repository";
import type { InterviewRepository } from "../interview-repository";

export interface FdapiContractFixture {
  repo: FdapiRepository;
  interviews: InterviewRepository;
  /** A study with no interviews yet. */
  studyId: string;
  /** A second, separate study. */
  otherStudyId: string;
}

const TRANSCRIPT: TranscriptEntry[] = [
  { speaker: "interviewer", text: "Hi Sam, what are you working on?", timestampMs: 0 },
  { speaker: "participant", text: "Job hunting at Acme.", timestampMs: 1500 },
];
const REDACTED: TranscriptEntry[] = [
  { speaker: "interviewer", text: "Hi [Participant], what are you working on?", timestampMs: 0 },
  { speaker: "participant", text: "Job hunting at [Company].", timestampMs: 1500 },
];

/** Shared behavioral contract for any FdapiRepository (in-memory and Supabase). */
export function runFdapiRepositoryContractTests(make: () => Promise<FdapiContractFixture>) {
  async function completed(
    interviews: InterviewRepository,
    studyId: string,
    redacted: TranscriptEntry[] | null = REDACTED,
  ): Promise<Interview> {
    const interview = await interviews.create({
      studyId,
      firstName: "Sam",
      email: "sam@example.com",
    });
    return interviews.update(interview.id, {
      status: "completed",
      completedAt: new Date(),
      transcript: TRANSCRIPT,
      redactedTranscript: redacted,
      redactedAt: redacted ? new Date() : null,
    });
  }

  async function approved(f: FdapiContractFixture, studyId = f.studyId): Promise<Interview> {
    const interview = await completed(f.interviews, studyId);
    const result = await f.repo.approve(
      interview.id,
      "admin-1",
      await f.repo.transcriptVersion(REDACTED),
    );
    expect(result.outcome).toBe("approved");
    return interview;
  }

  async function eventTypes(f: FdapiContractFixture, studyId = f.studyId) {
    return (await f.repo.listEvents(studyId, 0, 100)).map((e) => `${e.participantId}:${e.type}`);
  }

  describe("FdapiRepository contract", () => {
    describe("transcriptVersion", () => {
      it("is a sha256 that ignores timestamps", async () => {
        const { repo } = await make();
        const version = await repo.transcriptVersion(REDACTED);
        expect(version).toMatch(/^sha256:[0-9a-f]{64}$/);
        expect(await repo.transcriptVersion(REDACTED.map((t) => ({ ...t, timestampMs: 42 })))).toBe(
          version,
        );
        expect(await repo.transcriptVersion([REDACTED[0]])).not.toBe(version);
      });
    });

    describe("approve", () => {
      it("assigns P1 then P2, records the approval and writes approved events", async () => {
        const f = await make();
        const version = await f.repo.transcriptVersion(REDACTED);
        const first = await completed(f.interviews, f.studyId);
        const second = await completed(f.interviews, f.studyId);

        expect(await f.repo.approve(first.id, "admin-1", version)).toEqual({
          outcome: "approved",
          participantId: "P1",
          version,
        });
        expect(await f.repo.approve(second.id, "admin-1", version)).toMatchObject({
          outcome: "approved",
          participantId: "P2",
        });

        const stored = (await f.interviews.getById(first.id))!.anonymization;
        expect(stored.approvedAt).toBeInstanceOf(Date);
        expect(stored.approvedBy).toBe("admin-1");
        expect(stored.version).toBe(version);
        expect(stored.withdrawnAt).toBeNull();
        expect(stored.publicParticipantId).toBe("P1");

        const events = await f.repo.listEvents(f.studyId, 0, 100);
        expect(events.map((e) => [e.seq, e.participantId, e.type, e.version])).toEqual([
          [1, "P1", "approved", version],
          [2, "P2", "approved", version],
        ]);
        expect(events[0].at).toBeInstanceOf(Date);
        expect(await f.repo.getHeadSeq(f.studyId)).toBe(2);
      });

      it("is a no-op for a version that is already approved", async () => {
        const f = await make();
        const interview = await approved(f);
        const result = await f.repo.approve(
          interview.id,
          "admin-2",
          await f.repo.transcriptVersion(REDACTED),
        );
        expect(result).toMatchObject({ outcome: "already-approved", participantId: "P1" });
        expect(await f.repo.getHeadSeq(f.studyId)).toBe(1);
      });

      it("refuses a version the saved text no longer has", async () => {
        const f = await make();
        const interview = await completed(f.interviews, f.studyId);
        const result = await f.repo.approve(interview.id, "admin-1", "sha256:stale");
        expect(result).toEqual({
          outcome: "version-mismatch",
          version: await f.repo.transcriptVersion(REDACTED),
        });
        expect((await f.interviews.getById(interview.id))!.anonymization.approvedAt).toBeNull();
      });

      it("refuses an interview that isn't completed or has no saved redacted transcript", async () => {
        const f = await make();
        const version = await f.repo.transcriptVersion(REDACTED);
        const pending = await f.interviews.create({
          studyId: f.studyId,
          firstName: "Sam",
          email: "sam@example.com",
        });
        const unredacted = await completed(f.interviews, f.studyId, null);
        expect(await f.repo.approve(pending.id, "admin-1", version)).toEqual({
          outcome: "not-eligible",
        });
        expect(await f.repo.approve(unredacted.id, "admin-1", version)).toEqual({
          outcome: "not-eligible",
        });
        expect(await f.repo.getHeadSeq(f.studyId)).toBe(0);
      });

      it("reports an unknown interview", async () => {
        const { repo } = await make();
        expect(await repo.approve(randomUUID(), "admin-1", "sha256:x")).toEqual({
          outcome: "not-found",
        });
      });

      it("keeps seqs and participant numbers per study", async () => {
        const f = await make();
        await approved(f, f.studyId);
        const other = await completed(f.interviews, f.otherStudyId);
        const result = await f.repo.approve(
          other.id,
          "admin-1",
          await f.repo.transcriptVersion(REDACTED),
        );
        expect(result).toMatchObject({ participantId: "P1" });
        expect(await f.repo.getHeadSeq(f.otherStudyId)).toBe(1);
      });
    });

    describe("withdraw", () => {
      it("withdraws, writes withdrawn, and re-approval keeps the participant ID", async () => {
        const f = await make();
        const interview = await approved(f);

        expect(await f.repo.withdraw(interview.id)).toEqual({
          outcome: "withdrawn",
          participantId: "P1",
        });
        const stored = (await f.interviews.getById(interview.id))!.anonymization;
        expect(stored.approvedAt).toBeNull();
        expect(stored.withdrawnAt).toBeInstanceOf(Date);
        expect(await f.repo.countApproved(f.studyId)).toBe(0);

        expect(
          await f.repo.approve(interview.id, "admin-1", await f.repo.transcriptVersion(REDACTED)),
        ).toMatchObject({ outcome: "approved", participantId: "P1" });
        expect(await eventTypes(f)).toEqual(["P1:approved", "P1:withdrawn", "P1:approved"]);
      });

      it("does nothing for an interview that isn't approved", async () => {
        const f = await make();
        const interview = await completed(f.interviews, f.studyId);
        expect(await f.repo.withdraw(interview.id)).toEqual({ outcome: "not-approved" });
        expect(await f.repo.withdraw(randomUUID())).toEqual({ outcome: "not-found" });
        expect(await f.repo.getHeadSeq(f.studyId)).toBe(0);
      });
    });

    describe("changes made through InterviewRepository", () => {
      it("editing approved redacted text withdraws it", async () => {
        const f = await make();
        const interview = await approved(f);
        await f.interviews.update(interview.id, {
          redactedTranscript: [REDACTED[0], { ...REDACTED[1], text: "Job hunting." }],
        });
        expect((await f.interviews.getById(interview.id))!.anonymization.approvedAt).toBeNull();
        expect(await eventTypes(f)).toEqual(["P1:approved", "P1:withdrawn"]);
      });

      it("saving identical text keeps the approval", async () => {
        const f = await make();
        const interview = await approved(f);
        await f.interviews.update(interview.id, {
          redactedTranscript: REDACTED.map((t) => ({ ...t, timestampMs: t.timestampMs + 1 })),
          redactedAt: new Date(),
        });
        expect((await f.interviews.getById(interview.id))!.anonymization.approvedAt).not.toBeNull();
        expect(await f.repo.getHeadSeq(f.studyId)).toBe(1);
      });

      it("deleting an approved interview writes withdrawn, and its ID isn't reused", async () => {
        const f = await make();
        const interview = await approved(f);
        await f.interviews.delete(interview.id);
        expect(await eventTypes(f)).toEqual(["P1:approved", "P1:withdrawn"]);

        await approved(f);
        expect((await f.repo.listManifest(f.studyId)).map((m) => m.participantId)).toEqual(["P2"]);
      });
    });

    describe("reading approved transcripts", () => {
      it("lists approved transcripts in string order with turns only", async () => {
        const f = await make();
        const all: Interview[] = [];
        for (let i = 0; i < 10; i++) all.push(await approved(f));
        await f.repo.withdraw(all[2].id); // P3

        const transcripts = await f.repo.listApproved(f.studyId);
        expect(transcripts.map((t) => t.participantId)).toEqual([
          "P1",
          "P10",
          "P2",
          "P4",
          "P5",
          "P6",
          "P7",
          "P8",
          "P9",
        ]);
        expect(transcripts[0].turns).toEqual(
          REDACTED.map(({ speaker, text }) => ({ speaker, text })),
        );
        expect(transcripts[0].version).toBe(await f.repo.transcriptVersion(REDACTED));
        expect(transcripts[0].approvedAt).toBeInstanceOf(Date);
        expect(await f.repo.countApproved(f.studyId)).toBe(9);
      });

      it("pages by participant ID and filters by IDs", async () => {
        const f = await make();
        for (let i = 0; i < 4; i++) await approved(f);

        const page = await f.repo.listApproved(f.studyId, { afterParticipantId: "P1", limit: 2 });
        expect(page.map((t) => t.participantId)).toEqual(["P2", "P3"]);

        const picked = await f.repo.listApproved(f.studyId, { ids: ["P4", "P2", "P99"] });
        expect(picked.map((t) => t.participantId)).toEqual(["P2", "P4"]);
        expect(await f.repo.listApproved(f.studyId, { ids: [] })).toEqual([]);

        const manifest = await f.repo.listManifest(f.studyId, { afterParticipantId: "P2" });
        expect(manifest.map((m) => m.participantId)).toEqual(["P3", "P4"]);
        expect(Object.keys(manifest[0]).sort()).toEqual(["approvedAt", "participantId", "version"]);
      });

      it("never lists another study's transcripts", async () => {
        const f = await make();
        await approved(f, f.otherStudyId);
        expect(await f.repo.listApproved(f.studyId)).toEqual([]);
        expect(await f.repo.countApproved(f.studyId)).toBe(0);
        expect(await f.repo.getHeadSeq(f.studyId)).toBe(0);
      });

      it("lists events after a seq, up to a limit", async () => {
        const f = await make();
        for (let i = 0; i < 3; i++) await approved(f);
        const events = await f.repo.listEvents(f.studyId, 1, 1);
        expect(events.map((e) => [e.seq, e.participantId])).toEqual([[2, "P2"]]);
        expect(await f.repo.listEvents(f.studyId, 3, 10)).toEqual([]);
      });
    });

    describe("keys and scope", () => {
      it("creates and lists keys, and scopes them to studies", async () => {
        const f = await make();
        const suffix = randomUUID();
        const key = await f.repo.createApiKey(`contract-${suffix}`, `hash-${suffix}`);
        expect(key).toMatchObject({
          name: `contract-${suffix}`,
          keyHash: `hash-${suffix}`,
          revokedAt: null,
        });
        expect((await f.repo.listApiKeys()).map((k) => k.id)).toContain(key.id);

        expect(await f.repo.isStudyInScope(key.id, f.studyId)).toBe(false);
        await f.repo.grantStudy(key.id, f.studyId);
        await f.repo.grantStudy(key.id, f.studyId);
        expect(await f.repo.isStudyInScope(key.id, f.studyId)).toBe(true);
        expect(await f.repo.isStudyInScope(key.id, f.otherStudyId)).toBe(false);
      });

      it("lists and narrows a key's scope", async () => {
        const f = await make();
        const key = await f.repo.createApiKey(`scope-${randomUUID()}`, `hash-${randomUUID()}`);
        await f.repo.grantStudy(key.id, f.studyId);
        await f.repo.grantStudy(key.id, f.otherStudyId);
        expect(await f.repo.listScope(key.id)).toEqual([f.studyId, f.otherStudyId].sort());

        await f.repo.removeStudy(key.id, f.otherStudyId);
        await f.repo.removeStudy(key.id, f.otherStudyId);
        expect(await f.repo.listScope(key.id)).toEqual([f.studyId]);
        expect(await f.repo.isStudyInScope(key.id, f.otherStudyId)).toBe(false);
      });

      it("revokes a key once, keeping the first revocation time", async () => {
        const f = await make();
        const key = await f.repo.createApiKey(`revoke-${randomUUID()}`, `hash-${randomUUID()}`);
        const revoked = await f.repo.revokeApiKey(key.id);
        expect(revoked?.revokedAt).toBeInstanceOf(Date);
        const again = await f.repo.revokeApiKey(key.id);
        expect(again?.revokedAt?.getTime()).toBe(revoked?.revokedAt?.getTime());
        expect((await f.repo.listApiKeys()).find((k) => k.id === key.id)?.revokedAt).not.toBeNull();
        expect(await f.repo.revokeApiKey(randomUUID())).toBeNull();
      });

      it("allows a burst of 30 per key, then asks the caller to wait", async () => {
        const f = await make();
        const a = await f.repo.createApiKey(`rate-a-${randomUUID()}`, `hash-a-${randomUUID()}`);
        const b = await f.repo.createApiKey(`rate-b-${randomUUID()}`, `hash-b-${randomUUID()}`);
        for (let i = 0; i < 30; i++) expect(await f.repo.takeRateLimitToken(a.id)).toBe(0);
        expect(await f.repo.takeRateLimitToken(a.id)).toBeGreaterThanOrEqual(1);
        expect(await f.repo.takeRateLimitToken(b.id)).toBe(0);
      });

      it("records access", async () => {
        const f = await make();
        const key = await f.repo.createApiKey(`log-${randomUUID()}`, `hash-log-${randomUUID()}`);
        await expect(
          f.repo.logAccess({
            keyId: key.id,
            studyId: f.studyId,
            endpoint: "transcripts",
            versions: [{ participantId: "P1", version: "sha256:x" }],
          }),
        ).resolves.toBeUndefined();
      });
    });
  });
}
