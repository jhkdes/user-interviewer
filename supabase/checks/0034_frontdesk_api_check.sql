-- Post-apply check for migration 0034 (Front Desk API).
--
-- Paste the whole file into the Supabase SQL editor and run it. It is safe on
-- the shared Preview/Production database: everything runs in one block that
-- always ends by raising an exception, so every row it creates (a throwaway
-- study, interviews, events, a key) is rolled back.
--
-- Result:
--   ERROR: FDAPI CHECK PASSED ...         every check passed (the "error" is how
--                                          the block rolls itself back)
--   ERROR: FDAPI CHECK FAILED: <what>     a check failed; <what> says which
--   any other error                        something else is wrong, for example
--                                          the migration wasn't fully applied

do $$
declare
  v_study uuid;
  v_i1 uuid;
  v_i2 uuid;
  v_i3 uuid;
  v_key uuid;
  v_r jsonb;
  v_version text;
  v_events text;
  v_fn record;
  v_transcript jsonb := '[
    {"speaker": "interviewer", "text": "Hi Sam, what are you working on?", "timestampMs": 0},
    {"speaker": "participant", "text": "Job hunting at Acme.", "timestampMs": 1500}
  ]';
  v_redacted jsonb := '[
    {"speaker": "interviewer", "text": "Hi [Participant], what are you working on?", "timestampMs": 0},
    {"speaker": "participant", "text": "Job hunting at [Company].", "timestampMs": 1500}
  ]';
begin
  -- -------------------------------------------------------------------------
  -- 1. Structure
  -- -------------------------------------------------------------------------

  if (select count(*) from pg_class
       where relkind = 'r'
         and relname in ('fdapi_study_counters', 'fdapi_events', 'fdapi_api_keys',
                         'fdapi_key_studies', 'fdapi_rate_limits', 'fdapi_access_log')) <> 6 then
    raise exception 'FDAPI CHECK FAILED: one or more fdapi_ tables are missing';
  end if;

  if exists (select 1 from pg_class where relkind = 'r' and relname like 'fdapi\_%' and not relrowsecurity) then
    raise exception 'FDAPI CHECK FAILED: RLS is not enabled on every fdapi_ table';
  end if;

  if exists (select 1 from pg_class
              where relkind = 'r' and relname like 'fdapi\_%'
                and coalesce(obj_description(oid, 'pg_class'), '') not like 'Interviewer app internal (Front Desk API).%') then
    raise exception 'FDAPI CHECK FAILED: an fdapi_ table is missing its ownership comment';
  end if;

  if (select count(*) from information_schema.columns
       where table_name = 'interviews'
         and column_name in ('anonymization_approved_at', 'anonymization_approved_by',
                             'anonymization_version', 'anonymization_withdrawn_at',
                             'public_participant_id')) <> 5 then
    raise exception 'FDAPI CHECK FAILED: one or more interviews columns are missing';
  end if;

  if (select count(*) from pg_trigger
       where tgrelid = 'interviews'::regclass
         and tgname in ('interviews_fdapi_redacted_change', 'interviews_fdapi_delete',
                        'interviews_fdapi_participant_id_fixed')) <> 3 then
    raise exception 'FDAPI CHECK FAILED: one or more triggers on interviews are missing';
  end if;

  for v_fn in
    select p.oid, p.oid::regprocedure::text as signature
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'fdapi\_%'
  loop
    if has_function_privilege('anon', v_fn.oid, 'execute')
       or has_function_privilege('authenticated', v_fn.oid, 'execute') then
      raise exception 'FDAPI CHECK FAILED: anon or authenticated can execute %', v_fn.signature;
    end if;
    if not has_function_privilege('service_role', v_fn.oid, 'execute') then
      raise exception 'FDAPI CHECK FAILED: service_role cannot execute %', v_fn.signature;
    end if;
  end loop;

  -- -------------------------------------------------------------------------
  -- 2. Behaviour, on a throwaway study (rolled back at the end)
  -- -------------------------------------------------------------------------

  insert into studies (link_token) values ('fdapi-check-' || gen_random_uuid())
    returning id into v_study;

  insert into interviews (study_id, first_name, email, status, transcript, redacted_transcript)
    values (v_study, 'Sam', 'sam@example.com', 'completed', v_transcript, v_redacted)
    returning id into v_i1;
  insert into interviews (study_id, first_name, email, status, transcript, redacted_transcript)
    values (v_study, 'Alex', 'alex@example.com', 'completed', v_transcript, v_redacted)
    returning id into v_i2;

  v_version := fdapi_transcript_version(v_redacted);
  if v_version !~ '^sha256:[0-9a-f]{64}$' then
    raise exception 'FDAPI CHECK FAILED: unexpected version format %', v_version;
  end if;

  -- Approve two interviews: P1, P2.
  v_r := fdapi_approve(v_i1, 'fdapi-check', v_version);
  if v_r ->> 'outcome' <> 'approved' or v_r ->> 'participantId' <> 'P1' then
    raise exception 'FDAPI CHECK FAILED: first approval returned %', v_r;
  end if;
  v_r := fdapi_approve(v_i2, 'fdapi-check', v_version);
  if v_r ->> 'outcome' <> 'approved' or v_r ->> 'participantId' <> 'P2' then
    raise exception 'FDAPI CHECK FAILED: second approval returned %', v_r;
  end if;

  -- A stale expected version is refused.
  v_r := fdapi_approve(v_i1, 'fdapi-check', 'sha256:stale');
  if v_r ->> 'outcome' <> 'version-mismatch' then
    raise exception 'FDAPI CHECK FAILED: stale version returned %', v_r;
  end if;

  -- Saving identical text keeps the approval; changing the text withdraws it.
  update interviews set redacted_transcript = v_redacted where id = v_i1;
  if (select anonymization_approved_at from interviews where id = v_i1) is null then
    raise exception 'FDAPI CHECK FAILED: saving identical text withdrew the approval';
  end if;
  update interviews
     set redacted_transcript = jsonb_set(v_redacted, '{1,text}', '"Job hunting."')
   where id = v_i1;
  if (select anonymization_approved_at from interviews where id = v_i1) is not null then
    raise exception 'FDAPI CHECK FAILED: editing approved text did not withdraw it';
  end if;

  -- Withdraw and re-approve P2: same ID.
  v_r := fdapi_withdraw(v_i2);
  if v_r ->> 'outcome' <> 'withdrawn' then
    raise exception 'FDAPI CHECK FAILED: withdraw returned %', v_r;
  end if;
  v_r := fdapi_approve(v_i2, 'fdapi-check', v_version);
  if v_r ->> 'participantId' <> 'P2' then
    raise exception 'FDAPI CHECK FAILED: re-approval returned %', v_r;
  end if;

  -- Deleting approved P2 writes withdrawn; P2 is never reused.
  delete from interviews where id = v_i2;
  insert into interviews (study_id, first_name, email, status, transcript, redacted_transcript)
    values (v_study, 'Kim', 'kim@example.com', 'completed', v_transcript, v_redacted)
    returning id into v_i3;
  v_r := fdapi_approve(v_i3, 'fdapi-check', v_version);
  if v_r ->> 'participantId' <> 'P3' then
    raise exception 'FDAPI CHECK FAILED: new approval after a delete returned %', v_r;
  end if;

  -- A participant ID can't be changed.
  begin
    update interviews set public_participant_id = 'P9' where id = v_i3;
    raise exception 'FDAPI CHECK FAILED: public_participant_id could be changed';
  exception when raise_exception then
    if sqlerrm like 'FDAPI CHECK FAILED%' then raise; end if;
  end;

  -- Deleting the study writes withdrawn for the one still-approved interview (P3).
  delete from studies where id = v_study;

  select string_agg(participant_id || ':' || type, ',' order by seq) into v_events
    from fdapi_events where study_id = v_study;
  if v_events is distinct from
     'P1:approved,P2:approved,P1:withdrawn,P2:withdrawn,P2:approved,P2:withdrawn,P3:approved,P3:withdrawn' then
    raise exception 'FDAPI CHECK FAILED: unexpected event log %', v_events;
  end if;

  -- -------------------------------------------------------------------------
  -- 3. Rate limit and audit log
  -- -------------------------------------------------------------------------

  insert into fdapi_api_keys (name, key_hash)
    values ('fdapi-check-' || gen_random_uuid(), 'fdapi-check-' || gen_random_uuid())
    returning id into v_key;
  for i in 1..30 loop
    if fdapi_rate_limit_take(v_key) <> 0 then
      raise exception 'FDAPI CHECK FAILED: request % of the burst was refused', i;
    end if;
  end loop;
  if fdapi_rate_limit_take(v_key) < 1 then
    raise exception 'FDAPI CHECK FAILED: request 31 was allowed';
  end if;

  perform fdapi_log_access(v_key, v_study, 'transcripts', '[{"participantId": "P3", "version": "sha256:x"}]');
  if (select count(*) from fdapi_access_log where key_id = v_key) <> 1 then
    raise exception 'FDAPI CHECK FAILED: access log row not written';
  end if;

  raise exception 'FDAPI CHECK PASSED: all checks passed. Everything this check created has been rolled back.';
end;
$$;
