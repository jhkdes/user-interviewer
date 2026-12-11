import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { transcriptVersion } from "@/frontdesk-api/transcript-version";

/**
 * Migration 0034 (Front Desk API) against a real Postgres: every migration in
 * supabase/migrations applied in order to an in-memory PGlite database. No
 * Supabase project is needed, so these run everywhere.
 *
 * PGlite is single-connection, so the concurrency guarantee (the counter row's
 * lock serializing event writers) isn't exercised here; the tests cover what
 * each function and trigger writes.
 */

const MIGRATIONS_DIR = path.resolve(__dirname, "../migrations");

// Stand-ins for the parts of Supabase that the migrations touch but plain
// Postgres doesn't have.
const SUPABASE_STUBS = [
  "create role anon",
  "create role authenticated",
  "create role service_role",
  "create schema auth",
  "create table auth.users (id uuid primary key, email text)",
  "create schema storage",
  "create table storage.buckets (id text primary key, name text, public boolean)",
];

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  for (const statement of SUPABASE_STUBS) await db.exec(statement);
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    // gen_random_uuid() is built into Postgres 13+; PGlite has no pgcrypto.
    const sql = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8").replace(
      /create extension if not exists pgcrypto;/i,
      "",
    );
    await db.exec(sql);
  }
}, 120_000);

type Turn = { speaker: "interviewer" | "participant"; text: string; timestampMs?: number };

const TRANSCRIPT: Turn[] = [
  { speaker: "interviewer", text: "Hi Jae, what are you working on?", timestampMs: 0 },
  { speaker: "participant", text: "I'm job hunting at Acme.", timestampMs: 1500 },
];
const REDACTED: Turn[] = [
  { speaker: "interviewer", text: "Hi [Participant], what are you working on?", timestampMs: 0 },
  { speaker: "participant", text: "I'm job hunting at [Company].", timestampMs: 1500 },
];

async function one<T>(sql: string, params: unknown[] = []): Promise<T> {
  const result = await db.query<T>(sql, params);
  return result.rows[0];
}

async function createStudy(): Promise<string> {
  const token = `t-${Math.random().toString(36).slice(2)}`;
  const row = await one<{ id: string }>(
    "insert into studies (link_token) values ($1) returning id",
    [token],
  );
  return row.id;
}

async function createInterview(
  studyId: string,
  options: { status?: string; transcript?: Turn[] | null; redacted?: Turn[] | null } = {},
): Promise<string> {
  const transcript = options.transcript === undefined ? TRANSCRIPT : options.transcript;
  const redacted = options.redacted === undefined ? REDACTED : options.redacted;
  const row = await one<{ id: string }>(
    `insert into interviews (study_id, first_name, email, status, transcript, redacted_transcript)
     values ($1, 'Jae', 'jae@example.com', $2, $3, $4) returning id`,
    [
      studyId,
      options.status ?? "completed",
      transcript && JSON.stringify(transcript),
      redacted && JSON.stringify(redacted),
    ],
  );
  return row.id;
}

async function versionOf(transcript: Turn[] | null): Promise<string | null> {
  const row = await one<{ v: string | null }>("select fdapi_transcript_version($1::jsonb) as v", [
    transcript && JSON.stringify(transcript),
  ]);
  return row.v;
}

type Outcome = { outcome: string; participantId?: string; version?: string };

async function approve(interviewId: string, expectedVersion?: string | null): Promise<Outcome> {
  const expected = expectedVersion === undefined ? await versionOf(REDACTED) : expectedVersion;
  const row = await one<{ r: Outcome }>("select fdapi_approve($1, 'admin-user-id', $2) as r", [
    interviewId,
    expected,
  ]);
  return row.r;
}

async function withdraw(interviewId: string): Promise<Outcome> {
  const row = await one<{ r: Outcome }>("select fdapi_withdraw($1) as r", [interviewId]);
  return row.r;
}

type EventRow = { seq: string; participant_id: string; type: string; version: string | null };

async function events(studyId: string): Promise<EventRow[]> {
  const result = await db.query<EventRow>(
    "select seq::text, participant_id, type, version from fdapi_events where study_id = $1 order by seq",
    [studyId],
  );
  return result.rows;
}

type InterviewState = {
  anonymization_approved_at: Date | null;
  anonymization_approved_by: string | null;
  anonymization_version: string | null;
  anonymization_withdrawn_at: Date | null;
  public_participant_id: string | null;
};

async function state(interviewId: string): Promise<InterviewState> {
  return one<InterviewState>(
    `select anonymization_approved_at, anonymization_approved_by, anonymization_version,
            anonymization_withdrawn_at, public_participant_id
       from interviews where id = $1`,
    [interviewId],
  );
}

async function setRedacted(interviewId: string, redacted: Turn[] | null) {
  await db.query("update interviews set redacted_transcript = $2 where id = $1", [
    interviewId,
    redacted && JSON.stringify(redacted),
  ]);
}

describe("fdapi_transcript_version", () => {
  it("is a sha256 of the speakers and texts", async () => {
    expect(await versionOf(REDACTED)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("gives identical text the same version, ignoring timestampMs", async () => {
    const retimed = REDACTED.map((turn, i) => ({ ...turn, timestampMs: 9999 + i }));
    const untimed = REDACTED.map(({ speaker, text }) => ({ speaker, text }));
    const v = await versionOf(REDACTED);
    expect(await versionOf(retimed)).toBe(v);
    expect(await versionOf(untimed)).toBe(v);
  });

  it("changes when a text, a speaker or the order changes", async () => {
    const v = await versionOf(REDACTED);
    expect(await versionOf([{ ...REDACTED[0], text: "changed" }, REDACTED[1]])).not.toBe(v);
    expect(await versionOf([{ ...REDACTED[0], speaker: "participant" }, REDACTED[1]])).not.toBe(v);
    expect(await versionOf([REDACTED[1], REDACTED[0]])).not.toBe(v);
  });

  it("returns null for null", async () => {
    expect(await versionOf(null)).toBeNull();
  });
});

describe("transcriptVersion (TypeScript) matches fdapi_transcript_version (SQL)", () => {
  const cases: [string, Turn[]][] = [
    ["the sample transcript", REDACTED],
    ["an empty transcript", []],
    [
      "quotes, backslashes and JSON escapes",
      [
        { speaker: "participant", text: 'She said "no" \\ then\nleft.\tTabs\r\nand \b\f too' },
        { speaker: "interviewer", text: "Control \u0001\u001f and DEL \u007f" },
      ],
    ],
    [
      "non-ASCII text",
      [
        { speaker: "participant", text: "Café — naïve 日本語 😀   line separator" },
        { speaker: "interviewer", text: "" },
      ],
    ],
  ];

  it.each(cases)("for %s", async (_label, turns) => {
    expect(transcriptVersion(turns)).toBe(await versionOf(turns));
  });

  it("for turns with a missing text", async () => {
    const turns = [{ speaker: "interviewer" }] as unknown as Turn[];
    expect(transcriptVersion(turns)).toBe(await versionOf(turns));
  });

  it("for null", async () => {
    expect(transcriptVersion(null)).toBe(await versionOf(null));
  });
});

describe("fdapi_approve", () => {
  it("approves, assigns P1 then P2, and writes approved events in seq order", async () => {
    const studyId = await createStudy();
    const first = await createInterview(studyId);
    const second = await createInterview(studyId);
    const version = await versionOf(REDACTED);

    expect(await approve(first)).toEqual({ outcome: "approved", participantId: "P1", version });
    expect(await approve(second)).toEqual({ outcome: "approved", participantId: "P2", version });

    const s = await state(first);
    expect(s.anonymization_approved_at).not.toBeNull();
    expect(s.anonymization_approved_by).toBe("admin-user-id");
    expect(s.anonymization_version).toBe(version);
    expect(s.public_participant_id).toBe("P1");

    expect(await events(studyId)).toEqual([
      { seq: "1", participant_id: "P1", type: "approved", version },
      { seq: "2", participant_id: "P2", type: "approved", version },
    ]);
  });

  it("counts seqs and participant numbers separately per study", async () => {
    const a = await createStudy();
    const b = await createStudy();
    await approve(await createInterview(a));
    expect(await approve(await createInterview(b))).toMatchObject({ participantId: "P1" });
    expect((await events(b)).map((e) => e.seq)).toEqual(["1"]);
  });

  it("is a no-op for a version that is already approved", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    await approve(id);
    expect(await approve(id)).toMatchObject({ outcome: "already-approved", participantId: "P1" });
    expect(await events(studyId)).toHaveLength(1);
  });

  it("refuses when the saved text isn't the version the reviewer saw", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    const result = await approve(id, "sha256:stale");
    expect(result.outcome).toBe("version-mismatch");
    expect(result.version).toBe(await versionOf(REDACTED));
    expect((await state(id)).anonymization_approved_at).toBeNull();
    expect(await events(studyId)).toEqual([]);
  });

  it.each([
    ["in progress", { status: "in-progress" }],
    ["expired", { status: "expired" }],
    ["with no transcript", { transcript: null }],
    ["with an empty transcript", { transcript: [] }],
    ["with no saved redacted transcript", { redacted: null }],
    ["with an empty redacted transcript", { redacted: [] }],
  ])("refuses an interview %s", async (_label, options) => {
    const studyId = await createStudy();
    const id = await createInterview(studyId, options);
    expect((await approve(id)).outcome).toBe("not-eligible");
    expect(await events(studyId)).toEqual([]);
  });

  it("reports an unknown interview", async () => {
    expect((await approve("00000000-0000-0000-0000-000000000000")).outcome).toBe("not-found");
  });
});

describe("fdapi_withdraw", () => {
  it("withdraws and writes a withdrawn event", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    await approve(id);

    expect(await withdraw(id)).toEqual({ outcome: "withdrawn", participantId: "P1" });

    const s = await state(id);
    expect(s.anonymization_approved_at).toBeNull();
    expect(s.anonymization_withdrawn_at).not.toBeNull();
    expect(s.public_participant_id).toBe("P1");
    expect((await events(studyId)).map((e) => [e.seq, e.type, e.version])).toEqual([
      ["1", "approved", await versionOf(REDACTED)],
      ["2", "withdrawn", null],
    ]);
  });

  it("does nothing for an interview that isn't approved", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    expect((await withdraw(id)).outcome).toBe("not-approved");
    expect(await events(studyId)).toEqual([]);
  });

  it("reports an unknown interview", async () => {
    expect((await withdraw("00000000-0000-0000-0000-000000000000")).outcome).toBe("not-found");
  });

  it("re-approval keeps the participant ID, and identical text keeps its version", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    await approve(id);
    await withdraw(id);

    const again = await approve(id);
    expect(again).toEqual({
      outcome: "approved",
      participantId: "P1",
      version: await versionOf(REDACTED),
    });
    expect((await state(id)).anonymization_withdrawn_at).toBeNull();
    expect((await events(studyId)).map((e) => e.type)).toEqual([
      "approved",
      "withdrawn",
      "approved",
    ]);
  });
});

describe("editing approved redacted text", () => {
  it("withdraws when the text changes", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    await approve(id);

    const edited = [REDACTED[0], { ...REDACTED[1], text: "I'm job hunting." }];
    await setRedacted(id, edited);

    const s = await state(id);
    expect(s.anonymization_approved_at).toBeNull();
    expect(s.anonymization_withdrawn_at).not.toBeNull();
    expect((await events(studyId)).map((e) => [e.participant_id, e.type])).toEqual([
      ["P1", "approved"],
      ["P1", "withdrawn"],
    ]);

    // The edited text can then be approved as a new version, under the same ID.
    const newVersion = await versionOf(edited);
    expect(await approve(id, newVersion)).toEqual({
      outcome: "approved",
      participantId: "P1",
      version: newVersion,
    });
  });

  it("withdraws when the text is cleared", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    await approve(id);
    await setRedacted(id, null);
    expect((await state(id)).anonymization_approved_at).toBeNull();
    expect((await events(studyId)).map((e) => e.type)).toEqual(["approved", "withdrawn"]);
  });

  it("keeps the approval when only timestampMs changes or identical text is saved", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    await approve(id);

    await setRedacted(id, REDACTED);
    await setRedacted(
      id,
      REDACTED.map((turn) => ({ ...turn, timestampMs: (turn.timestampMs ?? 0) + 1 })),
    );

    expect((await state(id)).anonymization_approved_at).not.toBeNull();
    expect(await events(studyId)).toHaveLength(1);
  });

  it("writes nothing when the interview isn't approved", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    await setRedacted(id, [{ speaker: "interviewer", text: "something else" }]);
    expect(await events(studyId)).toEqual([]);
  });

  it("writes nothing for unrelated column updates on an approved interview", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    await approve(id);
    await db.query("update interviews set first_name = 'Someone' where id = $1", [id]);
    expect((await state(id)).anonymization_approved_at).not.toBeNull();
    expect(await events(studyId)).toHaveLength(1);
  });
});

describe("deleting interviews", () => {
  it("writes withdrawn before an approved interview is deleted, and the event outlives it", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    await approve(id);

    await db.query("delete from interviews where id = $1", [id]);

    expect((await events(studyId)).map((e) => [e.participant_id, e.type])).toEqual([
      ["P1", "approved"],
      ["P1", "withdrawn"],
    ]);
  });

  it("writes nothing when an unapproved or already withdrawn interview is deleted", async () => {
    const studyId = await createStudy();
    const never = await createInterview(studyId);
    const withdrawn = await createInterview(studyId);
    await approve(withdrawn);
    await withdraw(withdrawn);

    await db.query("delete from interviews where id = any($1)", [[never, withdrawn]]);

    expect((await events(studyId)).map((e) => e.type)).toEqual(["approved", "withdrawn"]);
  });

  it("never reuses a deleted participant's ID", async () => {
    const studyId = await createStudy();
    const p1 = await createInterview(studyId);
    const p2 = await createInterview(studyId);
    await approve(p1);
    await approve(p2);
    await db.query("delete from interviews where id = $1", [p2]);

    expect(await approve(await createInterview(studyId))).toMatchObject({ participantId: "P3" });
  });

  it("writes withdrawn for every approved interview when the study is deleted", async () => {
    const studyId = await createStudy();
    const a = await createInterview(studyId);
    const b = await createInterview(studyId);
    await createInterview(studyId);
    await approve(a);
    await approve(b);
    const keyId = (
      await one<{ id: string }>(
        "insert into fdapi_api_keys (name, key_hash) values ($1, $2) returning id",
        [`key-${studyId}`, `hash-${studyId}`],
      )
    ).id;
    await db.query("insert into fdapi_key_studies (key_id, study_id) values ($1, $2)", [
      keyId,
      studyId,
    ]);

    await db.query("delete from studies where id = $1", [studyId]);

    const log = await events(studyId);
    expect(log.map((e) => e.type)).toEqual(["approved", "approved", "withdrawn", "withdrawn"]);
    expect(new Set(log.slice(2).map((e) => e.participant_id))).toEqual(new Set(["P1", "P2"]));
    // The study drops out of the key's scope.
    const scope = await db.query("select 1 from fdapi_key_studies where study_id = $1", [studyId]);
    expect(scope.rows).toHaveLength(0);
  });
});

describe("participant IDs", () => {
  it("can't be changed once assigned", async () => {
    const studyId = await createStudy();
    const id = await createInterview(studyId);
    await approve(id);
    await expect(
      db.query("update interviews set public_participant_id = 'P9' where id = $1", [id]),
    ).rejects.toThrow(/cannot be changed/);
  });

  it("sort as plain strings, so P10 comes before P2", async () => {
    const studyId = await createStudy();
    for (let i = 0; i < 10; i++) await approve(await createInterview(studyId));
    const result = await db.query<{ public_participant_id: string }>(
      `select public_participant_id from interviews
        where study_id = $1 and anonymization_approved_at is not null
        order by public_participant_id`,
      [studyId],
    );
    expect(result.rows.map((r) => r.public_participant_id)).toEqual([
      "P1",
      "P10",
      "P2",
      "P3",
      "P4",
      "P5",
      "P6",
      "P7",
      "P8",
      "P9",
    ]);
  });
});

describe("fdapi_rate_limit_take", () => {
  async function createKey(): Promise<string> {
    const suffix = Math.random().toString(36).slice(2);
    const row = await one<{ id: string }>(
      "insert into fdapi_api_keys (name, key_hash) values ($1, $2) returning id",
      [`rate-${suffix}`, `hash-${suffix}`],
    );
    return row.id;
  }

  async function take(keyId: string): Promise<number> {
    return (await one<{ wait: number }>("select fdapi_rate_limit_take($1) as wait", [keyId])).wait;
  }

  it("allows a burst of 30, then asks the caller to wait", async () => {
    const keyId = await createKey();
    for (let i = 0; i < 30; i++) expect(await take(keyId)).toBe(0);
    expect(await take(keyId)).toBeGreaterThanOrEqual(1);
  });

  it("refills at 2 tokens a second, up to the burst size", async () => {
    const keyId = await createKey();
    for (let i = 0; i < 30; i++) await take(keyId);

    // Pretend 3 seconds have passed: 6 more requests fit.
    await db.query(
      "update fdapi_rate_limits set refilled_at = refilled_at - interval '3 seconds' where key_id = $1",
      [keyId],
    );
    for (let i = 0; i < 6; i++) expect(await take(keyId)).toBe(0);
    expect(await take(keyId)).toBeGreaterThanOrEqual(1);

    // A long idle period refills to 30, not more.
    await db.query(
      "update fdapi_rate_limits set refilled_at = refilled_at - interval '1 hour' where key_id = $1",
      [keyId],
    );
    for (let i = 0; i < 30; i++) expect(await take(keyId)).toBe(0);
    expect(await take(keyId)).toBeGreaterThanOrEqual(1);
  });

  it("keeps separate buckets per key", async () => {
    const a = await createKey();
    const b = await createKey();
    for (let i = 0; i < 30; i++) await take(a);
    expect(await take(a)).toBeGreaterThanOrEqual(1);
    expect(await take(b)).toBe(0);
  });
});

describe("ownership comments", () => {
  it("marks every fdapi_ table as interviewer app internal", async () => {
    const result = await db.query<{ table_name: string; comment: string | null }>(
      `select c.relname as table_name, obj_description(c.oid, 'pg_class') as comment
         from pg_class c
        where c.relkind = 'r' and c.relname like 'fdapi\\_%'`,
    );
    expect(result.rows.map((r) => r.table_name).sort()).toEqual([
      "fdapi_access_log",
      "fdapi_api_keys",
      "fdapi_events",
      "fdapi_key_studies",
      "fdapi_rate_limits",
      "fdapi_study_counters",
    ]);
    for (const row of result.rows) {
      expect(row.comment, row.table_name).toMatch(/^Interviewer app internal \(Front Desk API\)\./);
    }
  });
});

describe("fdapi_log_access", () => {
  it("records the key, study, endpoint and versions", async () => {
    const studyId = await createStudy();
    const versions = [{ participantId: "P1", version: "sha256:abc" }];
    await db.query("select fdapi_log_access(null, $1, 'transcripts', $2)", [
      studyId,
      JSON.stringify(versions),
    ]);
    const row = await one<{ endpoint: string; versions: unknown }>(
      "select endpoint, versions from fdapi_access_log where study_id = $1",
      [studyId],
    );
    expect(row).toEqual({ endpoint: "transcripts", versions });
  });
});
