-- A third way a voice call can end: the interview reached its hard stop and the
-- app ended the call itself, usually mid-conversation.
--
-- end_cause now allows:
--   'finished'    the interviewer wrapped the interview up itself
--   'time-limit'  the interview reached its hard stop and was ended on purpose
--   'interrupted' the call ended some other way (lost connection, long silence,
--                 the participant left, a provider error)
--
-- Apply by hand in the Supabase SQL editor, before deploying the code that
-- writes 'time-limit'. Purely a wider check: no data changes, nothing is
-- rewritten. Interviews already recorded as 'finished' keep that value.

alter table interviews drop constraint if exists interviews_end_cause_check;

alter table interviews
  add constraint interviews_end_cause_check
  check (end_cause in ('finished', 'interrupted', 'time-limit'));
