-- The proper nouns (people, companies, products, ...) found in an interview's
-- original transcript, so an admin reviewing the redacted transcript can see
-- what each one became. Detected once by the LLM, the first time someone
-- opens the review screens, and kept here: the original transcript doesn't
-- change once the interview is complete, so neither does this list.
--
-- Null means not detected yet. A JSON array of { "text", "kind" } objects,
-- where kind is person, company, product or other.
--
-- Interviewer app internal: read and written only by the dashboard, never
-- returned by the Partner API or the Front Desk API.

alter table interviews add column proper_nouns jsonb;

comment on column interviews.proper_nouns is
  'Interviewer app internal (redaction review). Proper nouns found in the original transcript: [{"text", "kind": person|company|product|other}]. Null = not detected yet.';
