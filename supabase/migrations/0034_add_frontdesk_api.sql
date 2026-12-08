-- Front Desk API (see frontdesk-api-plan.md and interviewer-api-requirements.md).
-- Front Desk answers site visitors' questions from interview transcripts that
-- an admin has redacted and approved. This migration adds the approval state,
-- the change feed Front Desk reads, and Front Desk's keys, rate limit and audit log.
--
--   interviews.anonymization_*         Approval state of an interview's redacted
--                                      transcript. approved_at not null means
--                                      Front Desk may serve it.
--   interviews.public_participant_id   "P3": the study-scoped ID Front Desk
--                                      cites. Assigned at first approval, never
--                                      changed, never reused within a study.
--   fdapi_study_counters               Per study: the last event seq and the last
--                                      participant number handed out.
--   fdapi_events                       The append-only change feed. One row per
--                                      approval or withdrawal. Never updated or deleted.
--   fdapi_api_keys                     Front Desk's API keys (hashes only).
--   fdapi_key_studies                  Which studies each key may read.
--   fdapi_rate_limits                  One token bucket per key.
--   fdapi_access_log                   Which transcript versions each key was
--                                      sent. Rows older than 90 days are deleted.
--
-- OWNERSHIP. Everything named fdapi_* belongs to the interviewer app: it is the
-- machinery behind /api/frontdesk, not Front Desk's own data. Front Desk shares
-- this Supabase project (its own tables are fd_*) but must never query these
-- tables or the interviews table directly. It reads only through the API, which
-- is what applies the approval rules and writes the audit log. Each table and
-- column carries a comment saying so.
--
-- The safety rules are enforced here, not in application code, so they hold on
-- every code path:
--   * Deleting an approved interview writes a `withdrawn` event first, in the
--     same transaction. This covers every delete path, including the cascade
--     from deleting a study.
--   * Changing an approved interview's redacted text withdraws the approval
--     and writes `withdrawn`, unless the speakers and text are unchanged.
--   * Event seqs and participant numbers come from the study's counter row,
--     which the incrementing upsert locks until commit. So events in a study
--     commit in seq order: a reader that has seen seq n never later sees a
--     smaller seq appear.
--   * A public_participant_id, once set, can't be changed.
--
-- fdapi_study_counters, fdapi_events and fdapi_access_log have no
-- foreign key to studies or interviews. The event log must outlive the rows it
-- describes, and the counter row must still exist while a study's interviews
-- are being cascade-deleted (their delete trigger writes events through it).
--
-- Apply by hand in the Supabase SQL editor, as with the earlier migrations,
-- BEFORE deploying the code that uses it. Purely additive: the code that is
-- already deployed ignores the new columns and tables. Requires 0018 (redacted
-- transcript) and 0001.
--
-- RLS is enabled with no policies, like the other tables: the app reads and
-- writes through the service-role key, and anon/authenticated get nothing.
-- Every function's execute right is revoked from public, anon and
-- authenticated, so PostgREST doesn't expose them to those roles.

-- ---------------------------------------------------------------------------
-- Approval state on interviews
-- ---------------------------------------------------------------------------

alter table interviews
  add column anonymization_approved_at timestamptz,
  add column anonymization_approved_by text,
  add column anonymization_version text,
  add column anonymization_withdrawn_at timestamptz,
  -- collate "C" so ordering is by plain string comparison (P10 before P2)
  -- whatever the database's locale. The API's keyset pagination relies on it.
  add column public_participant_id text collate "C";

create unique index interviews_study_public_participant_idx
  on interviews (study_id, public_participant_id)
  where public_participant_id is not null;

create index interviews_fdapi_approved_idx
  on interviews (study_id, public_participant_id)
  where anonymization_approved_at is not null;

-- ---------------------------------------------------------------------------
-- Counters and the event log
-- ---------------------------------------------------------------------------

create table fdapi_study_counters (
  study_id uuid primary key,
  last_seq bigint not null default 0,
  last_participant_number integer not null default 0
);

alter table fdapi_study_counters enable row level security;

create table fdapi_events (
  study_id uuid not null,
  seq bigint not null,
  participant_id text collate "C" not null,
  type text not null check (type in ('approved', 'withdrawn')),
  version text,
  -- Internal only, never returned by the API. Kept for debugging after the
  -- interview itself is gone, so it has no foreign key.
  interview_id uuid not null,
  at timestamptz not null default now(),
  primary key (study_id, seq),
  check ((type = 'approved') = (version is not null))
);

alter table fdapi_events enable row level security;

-- ---------------------------------------------------------------------------
-- Keys, scope, rate limit, audit
-- ---------------------------------------------------------------------------

create table fdapi_api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

alter table fdapi_api_keys enable row level security;

create table fdapi_key_studies (
  key_id uuid not null references fdapi_api_keys (id) on delete cascade,
  -- Deleting a study removes it from every key's scope, so the API then
  -- answers 404 study_not_found for it.
  study_id uuid not null references studies (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (key_id, study_id)
);

create index fdapi_key_studies_study_idx on fdapi_key_studies (study_id);

alter table fdapi_key_studies enable row level security;

create table fdapi_rate_limits (
  key_id uuid primary key references fdapi_api_keys (id) on delete cascade,
  tokens double precision not null,
  refilled_at timestamptz not null
);

alter table fdapi_rate_limits enable row level security;

create table fdapi_access_log (
  id bigint generated always as identity primary key,
  key_id uuid references fdapi_api_keys (id) on delete set null,
  study_id uuid not null,
  endpoint text not null,
  -- [{ "participantId": "P3", "version": "sha256:..." }, ...]
  versions jsonb not null default '[]',
  at timestamptz not null default now()
);

create index fdapi_access_log_at_idx on fdapi_access_log (at);
create index fdapi_access_log_study_idx on fdapi_access_log (study_id, at);

alter table fdapi_access_log enable row level security;

-- ---------------------------------------------------------------------------
-- Version hash
-- ---------------------------------------------------------------------------

-- The version of a redacted transcript: SHA-256 over its speakers and texts in
-- spoken order, and nothing else (no timestampMs, no approval metadata).
-- Identical text always gives the same version. Null in, null out.
create function fdapi_transcript_version(p_transcript jsonb)
returns text
language sql
immutable
strict
as $$
  select 'sha256:' || encode(sha256(convert_to(
    coalesce(
      (select jsonb_agg(jsonb_build_array(e.t ->> 'speaker', e.t ->> 'text') order by e.ord)
         from jsonb_array_elements(p_transcript) with ordinality as e(t, ord)),
      '[]'::jsonb
    )::text,
    'UTF8')), 'hex');
$$;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

-- Next event seq for a study. The upsert locks the study's counter row until
-- the calling transaction commits, which serializes event writers per study.
create function fdapi_next_seq(p_study_id uuid)
returns bigint
language sql
as $$
  insert into fdapi_study_counters as c (study_id, last_seq)
  values (p_study_id, 1)
  on conflict (study_id) do update set last_seq = c.last_seq + 1
  returning last_seq;
$$;

-- Next participant number for a study. Never decreases, so a deleted
-- participant's ID is never handed out again.
create function fdapi_next_participant_number(p_study_id uuid)
returns integer
language sql
as $$
  insert into fdapi_study_counters as c (study_id, last_participant_number)
  values (p_study_id, 1)
  on conflict (study_id) do update set last_participant_number = c.last_participant_number + 1
  returning last_participant_number;
$$;

create function fdapi_write_event(
  p_study_id uuid,
  p_participant_id text,
  p_type text,
  p_version text,
  p_interview_id uuid
) returns bigint
language plpgsql
as $$
declare
  v_seq bigint;
begin
  v_seq := fdapi_next_seq(p_study_id);
  insert into fdapi_events (study_id, seq, participant_id, type, version, interview_id)
  values (p_study_id, v_seq, p_participant_id, p_type, p_version, p_interview_id);
  return v_seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- Actions: approve and withdraw
-- ---------------------------------------------------------------------------

-- Approves an interview's saved redacted transcript for Front Desk.
--
-- p_expected_version is the version of the text the reviewer looked at. If the
-- saved text has changed since, nothing is approved.
--
-- Returns jsonb { "outcome": ..., "participantId"?, "version"? } where outcome is:
--   approved          Approved now; an `approved` event was written.
--   already-approved  This exact version was already approved; nothing changed.
--   not-found         No such interview.
--   not-eligible      Not completed, no transcript, or no saved redacted transcript.
--   version-mismatch  The saved text isn't the version the reviewer saw.
create function fdapi_approve(
  p_interview_id uuid,
  p_approved_by text,
  p_expected_version text
) returns jsonb
language plpgsql
as $$
declare
  v_row interviews;
  v_version text;
  v_participant_id text;
begin
  select * into v_row from interviews where id = p_interview_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not-found');
  end if;

  if v_row.status <> 'completed'
     or v_row.transcript is null
     or jsonb_typeof(v_row.transcript) <> 'array'
     or jsonb_array_length(v_row.transcript) = 0
     or v_row.redacted_transcript is null
     or jsonb_typeof(v_row.redacted_transcript) <> 'array'
     or jsonb_array_length(v_row.redacted_transcript) = 0 then
    return jsonb_build_object('outcome', 'not-eligible');
  end if;

  v_version := fdapi_transcript_version(v_row.redacted_transcript);
  if v_version is distinct from p_expected_version then
    return jsonb_build_object('outcome', 'version-mismatch', 'version', v_version);
  end if;

  if v_row.anonymization_approved_at is not null and v_row.anonymization_version = v_version then
    return jsonb_build_object(
      'outcome', 'already-approved',
      'participantId', v_row.public_participant_id,
      'version', v_version
    );
  end if;

  v_participant_id := coalesce(
    v_row.public_participant_id,
    'P' || fdapi_next_participant_number(v_row.study_id)
  );

  update interviews
     set anonymization_approved_at = now(),
         anonymization_approved_by = p_approved_by,
         anonymization_version = v_version,
         anonymization_withdrawn_at = null,
         public_participant_id = v_participant_id
   where id = p_interview_id;

  perform fdapi_write_event(v_row.study_id, v_participant_id, 'approved', v_version, p_interview_id);

  return jsonb_build_object('outcome', 'approved', 'participantId', v_participant_id, 'version', v_version);
end;
$$;

-- Withdraws an interview's approval.
--
-- Returns jsonb { "outcome": ... } where outcome is:
--   withdrawn     Withdrawn now; a `withdrawn` event was written.
--   not-approved  It wasn't approved; nothing changed.
--   not-found     No such interview.
create function fdapi_withdraw(p_interview_id uuid)
returns jsonb
language plpgsql
as $$
declare
  v_row interviews;
begin
  select * into v_row from interviews where id = p_interview_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not-found');
  end if;

  if v_row.anonymization_approved_at is null then
    return jsonb_build_object('outcome', 'not-approved');
  end if;

  update interviews
     set anonymization_approved_at = null,
         anonymization_withdrawn_at = now()
   where id = p_interview_id;

  perform fdapi_write_event(v_row.study_id, v_row.public_participant_id, 'withdrawn', null, p_interview_id);

  return jsonb_build_object('outcome', 'withdrawn', 'participantId', v_row.public_participant_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers on interviews
-- ---------------------------------------------------------------------------

-- Approved redacted text changed: withdraw, unless the speakers and text are
-- unchanged (for example only timestampMs differs, or identical text was saved).
create function fdapi_on_redacted_transcript_change()
returns trigger
language plpgsql
as $$
begin
  if fdapi_transcript_version(new.redacted_transcript) is distinct from old.anonymization_version then
    new.anonymization_approved_at := null;
    new.anonymization_withdrawn_at := now();
    perform fdapi_write_event(old.study_id, old.public_participant_id, 'withdrawn', null, old.id);
  end if;
  return new;
end;
$$;

create trigger interviews_fdapi_redacted_change
  before update of redacted_transcript on interviews
  for each row
  when (old.anonymization_approved_at is not null
        and old.redacted_transcript is distinct from new.redacted_transcript)
  execute function fdapi_on_redacted_transcript_change();

-- An approved interview is being deleted: write `withdrawn` first, in the same
-- transaction. Fires for cascaded deletes too (deleting the study).
create function fdapi_on_interview_delete()
returns trigger
language plpgsql
as $$
begin
  perform fdapi_write_event(old.study_id, old.public_participant_id, 'withdrawn', null, old.id);
  return old;
end;
$$;

create trigger interviews_fdapi_delete
  before delete on interviews
  for each row
  when (old.anonymization_approved_at is not null)
  execute function fdapi_on_interview_delete();

-- A participant ID never changes once assigned.
create function fdapi_keep_participant_id()
returns trigger
language plpgsql
as $$
begin
  raise exception 'public_participant_id cannot be changed once assigned (interview %)', old.id;
end;
$$;

create trigger interviews_fdapi_participant_id_fixed
  before update of public_participant_id on interviews
  for each row
  when (old.public_participant_id is not null
        and new.public_participant_id is distinct from old.public_participant_id)
  execute function fdapi_keep_participant_id();

-- ---------------------------------------------------------------------------
-- Rate limit and audit
-- ---------------------------------------------------------------------------

-- Takes one token from the key's bucket: capacity p_capacity (the burst),
-- refilled continuously at p_per_second. Returns 0 when the request is
-- allowed, otherwise the whole seconds to wait before retrying (at least 1).
create function fdapi_rate_limit_take(
  p_key_id uuid,
  p_capacity integer default 30,
  p_per_second double precision default 2
) returns integer
language plpgsql
as $$
declare
  v_tokens double precision;
  v_refilled_at timestamptz;
  v_now timestamptz := clock_timestamp();
begin
  insert into fdapi_rate_limits (key_id, tokens, refilled_at)
  values (p_key_id, p_capacity, v_now)
  on conflict (key_id) do nothing;

  select tokens, refilled_at into v_tokens, v_refilled_at
    from fdapi_rate_limits
   where key_id = p_key_id
   for update;

  v_tokens := least(
    p_capacity::double precision,
    v_tokens + greatest(extract(epoch from v_now - v_refilled_at), 0) * p_per_second
  );

  if v_tokens >= 1 then
    update fdapi_rate_limits set tokens = v_tokens - 1, refilled_at = v_now where key_id = p_key_id;
    return 0;
  end if;

  update fdapi_rate_limits set tokens = v_tokens, refilled_at = v_now where key_id = p_key_id;
  return greatest(ceil((1 - v_tokens) / p_per_second)::integer, 1);
end;
$$;

-- Records which transcript versions a key was sent. On about one call in a
-- hundred, also deletes rows older than 90 days.
create function fdapi_log_access(
  p_key_id uuid,
  p_study_id uuid,
  p_endpoint text,
  p_versions jsonb
) returns void
language plpgsql
as $$
begin
  insert into fdapi_access_log (key_id, study_id, endpoint, versions)
  values (p_key_id, p_study_id, p_endpoint, coalesce(p_versions, '[]'::jsonb));

  if random() < 0.01 then
    delete from fdapi_access_log where at < now() - interval '90 days';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Comments: ownership and purpose, visible in the Supabase table editor
-- ---------------------------------------------------------------------------

comment on table fdapi_study_counters is
  'Interviewer app internal (Front Desk API). Per-study event seq and participant number counters. Front Desk must not query this table; it reads only through /api/frontdesk.';
comment on table fdapi_events is
  'Interviewer app internal (Front Desk API). Append-only change feed behind /api/frontdesk/.../changes. Never updated or deleted. Front Desk must not query this table; it reads only through /api/frontdesk.';
comment on table fdapi_api_keys is
  'Interviewer app internal (Front Desk API). Hashes of the API keys Front Desk uses to call /api/frontdesk.';
comment on table fdapi_key_studies is
  'Interviewer app internal (Front Desk API). Which studies each Front Desk API key may read.';
comment on table fdapi_rate_limits is
  'Interviewer app internal (Front Desk API). Token bucket per API key: burst 30, refilled at 2 per second.';
comment on table fdapi_access_log is
  'Interviewer app internal (Front Desk API). Audit of which transcript versions each key was sent. Kept 90 days.';

comment on column interviews.anonymization_approved_at is
  'When an admin approved the redacted transcript for Front Desk. Null means not shareable. Set only by fdapi_approve/fdapi_withdraw and the fdapi_ triggers. Front Desk must not read interviews directly; it reads only through /api/frontdesk.';
comment on column interviews.anonymization_approved_by is
  'Supabase auth user id of the admin who approved the redacted transcript for Front Desk.';
comment on column interviews.anonymization_version is
  'fdapi_transcript_version of the approved redacted transcript: sha256 over speakers and texts only.';
comment on column interviews.anonymization_withdrawn_at is
  'When the Front Desk approval was withdrawn, by an admin or by an edit to the approved redacted text. Cleared on re-approval.';
comment on column interviews.public_participant_id is
  'Study-scoped ID (P1, P2, ...) that Front Desk cites. Assigned at first approval; never changed or reused.';

comment on function fdapi_transcript_version(jsonb) is
  'Front Desk API: version hash of a redacted transcript (speakers and texts only).';
comment on function fdapi_approve(uuid, text, text) is
  'Front Desk API: approve an interview''s saved redacted transcript. Admin action, called by the interviewer app.';
comment on function fdapi_withdraw(uuid) is
  'Front Desk API: withdraw an interview''s approval. Admin action, called by the interviewer app.';
comment on function fdapi_rate_limit_take(uuid, integer, double precision) is
  'Front Desk API: take one token from a key''s rate-limit bucket. Returns 0 if allowed, else seconds to wait.';
comment on function fdapi_log_access(uuid, uuid, text, jsonb) is
  'Front Desk API: record which transcript versions a key was sent; prunes rows older than 90 days.';
comment on function fdapi_write_event(uuid, text, text, text, uuid) is
  'Front Desk API internal: append a change-feed event under the study counter lock.';
comment on function fdapi_next_seq(uuid) is
  'Front Desk API internal: next event seq for a study; locks the counter row until commit.';
comment on function fdapi_next_participant_number(uuid) is
  'Front Desk API internal: next participant number for a study; never decreases.';

-- ---------------------------------------------------------------------------
-- Only the service role may call these.
-- ---------------------------------------------------------------------------

revoke execute on function fdapi_transcript_version(jsonb) from public, anon, authenticated;
revoke execute on function fdapi_next_seq(uuid) from public, anon, authenticated;
revoke execute on function fdapi_next_participant_number(uuid) from public, anon, authenticated;
revoke execute on function fdapi_write_event(uuid, text, text, text, uuid) from public, anon, authenticated;
revoke execute on function fdapi_approve(uuid, text, text) from public, anon, authenticated;
revoke execute on function fdapi_withdraw(uuid) from public, anon, authenticated;
revoke execute on function fdapi_on_redacted_transcript_change() from public, anon, authenticated;
revoke execute on function fdapi_on_interview_delete() from public, anon, authenticated;
revoke execute on function fdapi_keep_participant_id() from public, anon, authenticated;
revoke execute on function fdapi_rate_limit_take(uuid, integer, double precision) from public, anon, authenticated;
revoke execute on function fdapi_log_access(uuid, uuid, text, jsonb) from public, anon, authenticated;
