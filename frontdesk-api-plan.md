# Front Desk API: implementation plan

Status: draft. Implements `interviewer-api-requirements.md` in this repo (the interviewer app). References to existing code are as of migration `0033`.

## What exists today

| Need                                                                      | What the app already has                                                                                                               |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Hashed bearer keys, constant-time match                                   | `src/partner-api/authenticate.ts`, `api-key.ts`                                                                                        |
| Route wrapper with request ID, logging, `500` handling                    | `src/partner-api/with-partner.ts`                                                                                                      |
| Error shape `{ error: { code, message } }`                                | `src/partner-api/errors.ts`                                                                                                            |
| Rate limit in Postgres, atomic via a SQL function                         | `partner_rate_limit_hit()` in migration `0031`                                                                                         |
| Repository pattern: interface, in-memory, Supabase, shared contract tests | `src/repositories/`                                                                                                                    |
| OpenAPI document with a conformance test                                  | `src/partner-api/openapi.yaml`, `openapi-conformance.test.ts`                                                                          |
| Redacted transcript storage and review screen                             | `interviews.redacted_transcript`, `/dashboard/studies/[studyId]/interviews/[interviewId]/export/edit`, `PATCH .../redacted-transcript` |
| Admin check                                                               | `src/pm-auth/require-admin.ts`                                                                                                         |

Gaps that shape the plan:

- **Four delete paths**, none of which knows about approval: the dashboard's interview delete and study delete, and the partner API's interview delete and study delete. Deleting a study removes its interviews by database cascade, so no application code sees those deletions.
- **Redacted text is saved by a generic `interviewRepo.update`.** Any future code path could change approved text without withdrawing it.
- **The Supabase JavaScript client can't run a multi-statement transaction**, so every "change state and write an event" step must be a Postgres function or trigger.

## Approach

**Database triggers enforce the invariants, and functions perform the actions.** The API requirements' safety rules hold even if application code forgets them:

| Rule                                                                             | Enforced by                                                                                                                                                                |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deleting an approved interview writes `withdrawn` first, in the same transaction | `BEFORE DELETE` trigger on `interviews`. Covers all four delete paths, including the cascade from a study delete                                                           |
| Changing approved redacted text withdraws it (decision 2)                        | `BEFORE UPDATE` trigger on `interviews`. If `redacted_transcript` changes and its hash differs from `anonymization_version`, it clears the approval and writes `withdrawn` |
| `seq` is gap-free in commit order per study                                      | Allocated from a per-study counter row, locked with `FOR UPDATE`                                                                                                           |
| Participant IDs are never reused                                                 | Same counter row, with a number that only increases                                                                                                                        |
| Event rows survive deletes                                                       | No foreign keys from the event log to `interviews` or `studies`                                                                                                            |

Approve and withdraw are explicit admin actions, implemented as SQL functions called through `rpc`, like `partner_rate_limit_hit`.

**The version is computed in SQL**, from the stored `redacted_transcript`, so the hash always matches the stored text:

```sql
'sha256:' || encode(sha256(convert_to(
  (select jsonb_agg(jsonb_build_array(t->>'speaker', t->>'text') order by ord)
     from jsonb_array_elements(redacted_transcript) with ordinality as e(t, ord))::text,
  'UTF8')), 'hex')
```

It covers only speakers and text, in spoken order, and leaves out `timestampMs` and approval metadata, as the version requirements say. The same function is used by the approve action and the update trigger.

## Phase 1: migration `0034_add_frontdesk_api.sql`

All new tables and functions are prefixed `fdapi_`, short for "the API that serves Front Desk". They belong to the interviewer app. Front Desk's own tables in the same Supabase project are `fd_*`, and Front Desk never queries `fdapi_*` or `interviews` directly. Each table and the new `interviews` columns carry a database comment saying so.

Purely additive, applied by hand before deploying the code that uses it, like earlier migrations.

**Columns on `interviews`:**

- `anonymization_approved_at timestamptz`
- `anonymization_approved_by text` (the approver's Supabase auth user ID)
- `anonymization_version text`
- `anonymization_withdrawn_at timestamptz`
- `public_participant_id text`
- Unique index on `(study_id, public_participant_id)` where `public_participant_id` is not null

**New tables:**

| Table                  | Columns                                                                                                                                | Notes                                                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `fdapi_study_counters` | `study_id` (pk), `last_seq bigint`, `last_participant_number int`                                                                      | No foreign key to `studies`. A study-delete cascade fires the interview trigger, which needs this row to still exist |
| `fdapi_events`         | `study_id`, `seq`, `participant_id`, `type` (`approved`, `withdrawn`), `version`, `interview_id` (no foreign key, internal only), `at` | Primary key `(study_id, seq)`. Never updated or deleted                                                              |
| `fdapi_api_keys`       | `id`, `name`, `key_hash`, `revoked_at`, `created_at`                                                                                   | A separate scope from `api_partners`                                                                                 |
| `fdapi_key_studies`    | `key_id`, `study_id`                                                                                                                   | Foreign key to `studies` `on delete cascade`, so a deleted study drops out of scope and returns `404`                |
| `fdapi_rate_limits`    | `key_id` (pk), `tokens real`, `refilled_at`                                                                                            | A token bucket: capacity 30, refilled at 2 per second (120 per minute)                                               |
| `fdapi_access_log`     | `key_id`, `study_id`, `endpoint`, `versions jsonb`, `at`                                                                               | Audit of transcript text requests. Kept for 90 days. Index on `at`                                                   |

**Functions** (execute revoked from `public`, `anon` and `authenticated`, as in `0031`):

| Function                                                     | Does                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fdapi_transcript_version(jsonb)`                            | The hash above                                                                                                                                                                                                                                                                  |
| `fdapi_approve(interview_id, approved_by, expected_version)` | Locks the counter row. Requires a completed interview with a saved redacted transcript whose current hash equals `expected_version` (what the reviewer saw). Assigns `P<n>` if the interview has no ID yet. Sets approval and version, clears `withdrawn_at`, writes `approved` |
| `fdapi_withdraw(interview_id)`                               | If approved: clears `approved_at`, sets `withdrawn_at`, writes `withdrawn`. Otherwise does nothing                                                                                                                                                                              |
| `fdapi_rate_limit_take(key_id)`                              | Atomic token-bucket step. Returns allowed, or the seconds to wait                                                                                                                                                                                                               |
| `fdapi_log_access(key_id, study_id, endpoint, versions)`     | Inserts an audit row. On about one call in a hundred, also deletes rows older than 90 days, the same tidy-up pattern as `partner_rate_limit_hit`                                                                                                                                |

**Triggers on `interviews`:** the delete and redacted-text triggers from the table above. Both call one internal helper that writes `withdrawn` under the counter lock.

**Tests (done):** `supabase/__tests__/0034-frontdesk-api.test.ts` applies every migration in order to an in-memory Postgres (PGlite, a dev dependency), so it runs everywhere without a Supabase project or Docker. It has 34 tests covering:

- the version hash
- approve, withdraw and re-approve
- each trigger
- that a participant ID isn't reused after a delete
- a study delete that writes `withdrawn` for every approved interview
- the rate limit and the audit log

PGlite has a single connection, so the per-study lock that keeps `seq` in commit order isn't exercised. It relies on Postgres row locking: the counter upsert holds the row until commit.

## Phase 2: domain and repositories (done)

- **Domain.** `Interview` has a read-only `anonymization` field: `approvedAt`, `approvedBy`, `version`, `withdrawnAt` and `publicParticipantId`. It isn't part of `InterviewUpdate`, so it can change only through `approve` and `withdraw` or the triggers. The Front Desk API types are in `src/domain/frontdesk-api.ts`.
- **`FdapiRepository`** (`src/repositories/fdapi-repository.ts`) has these methods:
  - `transcriptVersion`, `approve` and `withdraw`
  - `getHeadSeq` and `listEvents`
  - `listApproved` and `listManifest`, which order by participant ID in plain string order and support `afterParticipantId`, `limit` and `ids`
  - `countApproved`
  - `createApiKey`, `listApiKeys`, `grantStudy` and `isStudyInScope`
  - `takeRateLimitToken` and `logAccess`
- **Supabase implementation.** It reads only the approval columns and `redacted_transcript` from `interviews`, never names, email addresses or the raw transcript.
- **In-memory implementation.** It registers hooks on `InMemoryInterviewRepository` that imitate the delete and edit triggers.
- **Version hash in TypeScript.** `src/frontdesk-api/transcript-version.ts` computes the same value as `fdapi_transcript_version`, and a parity test against PGlite checks this, including escapes, control characters and non-ASCII text. The in-memory repository uses it. The Supabase repository asks the database.
- **Tests.** The shared contract test (`fdapi-repository.contract.ts`) runs against the in-memory implementation. The Supabase run is an integration test that's skipped without a test database, like the other Supabase repository tests. So the Supabase implementation is type-checked but hasn't been run yet. It will first run against the real database in Phase 5's rollout check, or sooner if a test project is set up.

## Phase 3: approval in the dashboard (done)

- **Where approval happens.** On the export page (`export/page.tsx`), not the edit page. The export page shows only the _saved_ redacted transcript and redirects to the editor when nothing is saved, so the admin approves exactly the text in front of them. The panel (`export/front-desk-panel.tsx`) is `print:hidden`, so it never appears in the printed report.
- **The panel** shows:
  - the status: not approved, approved as `P3` with the time, or withdrawn (re-approving keeps the same ID)
  - **Approve for Front Desk**, behind a `confirm()`. It posts the version of the text on the page, computed server-side. Disabled with the reason when the interview isn't eligible (`approvalBlocker`)
  - **Withdraw from Front Desk** once approved, behind a `confirm()`
  - the server's error message, e.g. when the text changed after the page loaded
  - a collapsed "Changes from the original transcript" section: a word diff (`src/frontdesk-api/word-diff.ts`) of each changed turn (decision 3). The diff is computed on the server (`changed-turns.ts`), so the raw transcript never reaches the browser, only the changed turns. If the turn counts differ, the section is left out.
- **Routes** in `src/app/api/studies/[id]/interviews/[interviewId]/frontdesk-approval/route.ts`, both admin-only through the new `requireAdminContext` (which also returns the approver's user ID), and both answering 404 for an interview in another study:
  - `POST`, body `{ expectedVersion }`: `200 { outcome: "approved" | "already-approved", participantId, version }`, `409 { error, version }` if the saved text changed, `422` if not eligible, `400` without `expectedVersion`.
  - `DELETE`: `200 { outcome: "withdrawn", participantId }` or `200 { outcome: "not-approved" }`.
- **Interview list:** a badge, "Front Desk · P3" or "Front Desk withdrawn" (`src/app/dashboard/front-desk-badge.tsx`). Never-approved interviews show nothing.
- **Saving edits** in the existing `PATCH .../redacted-transcript` route needed no code change. The update trigger withdraws approved text when it changes, and the panel then shows it as withdrawn. Saving identical text keeps the approval, because the hash is unchanged.
- **Tests:** the route (against the in-memory repositories), the panel and badge components, the diff, the status helpers and the turn pairing.

## Phase 4: the API (done)

What was built, in `src/frontdesk-api/` and `src/app/api/frontdesk/studies/[studyId]/`:

- **`withFrontDesk`** (`with-frontdesk.ts`) runs, in order: key authentication (`401`), a rate-limit token (`429` with `Retry-After`), then the scope check (`404 study_not_found`, one identical body for a malformed, unknown, deleted or out-of-scope study). So `400` and `404` answers count against the rate limit. Any unexpected error is `500 internal`. One log line per request, with the key's name, never the key.
- **Keys** start with `fdk_` (`api-key.ts`), hashed with the partner API's SHA-256. `authenticate.ts` compares hashes in constant time.
- **Handlers:** `study.ts`, `transcripts.ts`, `changes.ts`. Each response is built from explicit fields. Every response, errors included, carries `X-Request-Id` and `Cache-Control: no-store`.
- **Tokens** (`tokens.ts`): cursor `{ v: 1, seq }`, page token `{ v: 1, seq, after }`, base64url JSON, strictly validated. A cursor isn't accepted as a page token and vice versa.
- **The study endpoint** answers `500` if `FRONTDESK_INTERVIEW_BASE_URL` isn't set, rather than fall back to the request's host.
- **`/transcripts`:**
  - `ids` can't be combined with `view`, `page` or `limit` (`400`). Malformed IDs (anything but `P<n>`), an empty list or more than 50 are `400`. Duplicates are ignored.
  - A page token is sent back with the same `view` it came from.
  - Whether there's a next page is a separate one-row read after a full page, not a `limit + 1` read: Supabase caps a query at 1,000 rows, which is the manifest's maximum.
  - The audit log gets one row per full-view or `ids` response, with endpoint `transcripts` or `transcripts?ids`. The manifest isn't logged, as it returns no text.
- **`/changes`:** a `withdrawn` change has no `version` field (as in the requirements' example), rather than `version: null`.
- **`openapi.yaml`** in `src/frontdesk-api/`: the document for the Front Desk team.
- **Tests** (all against the in-memory repositories):
  - `src/app/api/frontdesk/__tests__/frontdesk-api.test.ts`: the behaviour of every endpoint and of the wrapper, including keyset paging across a withdrawal, the head-before-rows order, the audit log, and the 1,000-row cap.
  - `openapi-conformance.test.ts`: every kind of response, errors included, validates against `openapi.yaml`.
  - `field-allowlist.test.ts`: interviews full of personal data go through every endpoint; the raw responses contain none of it, nor any forbidden key.
  - The route-protection and middleware tests pin that `/api/frontdesk` never needs a PM session (the middleware's matcher doesn't include it).
- **Not run yet against the real database.** The Supabase repository behind these routes is type-checked and was reviewed for this phase, but runs for the first time in Phase 5's rollout check.

The original plan for this phase:

- **`withFrontDesk` wrapper.** Authenticates against `fdapi_api_keys`, takes a rate-limit token, assigns a request ID and logs each request. It also checks study scope: a study that is unknown, out of scope or not a UUID gets `404 study_not_found` with an identical body, so the response never reveals whether the study exists.
- **Error codes.** Add `study_not_found` and `invalid_request` to the error codes. A temporary failure (for example a database error) is always `5xx`, never `404`.
- **Cursor and page tokens.** Both are base64url JSON with a version field: `{ v: 1, seq }` for the cursor, `{ v: 1, seq, after }` for a page token. Anything that doesn't decode returns `400`. They aren't signed: tampering only changes the caller's own position, and scope is checked on every request.
- **Routes** under `src/app/api/frontdesk/studies/[studyId]/`, each `force-dynamic`:
  - `route.ts` (study): `interviewUrls` built from a new environment variable, `FRONTDESK_INTERVIEW_BASE_URL`, set to the production domain in both environments. It isn't built from `APP_BASE_URL`, which differs per environment. Links use the `/interview/<token>` route. Both links are null only when the study is closed. An expired link is still returned.
  - `transcripts/route.ts`:
    - Read the head `seq` first, then the rows. With that order, anything committed between the two reads appears after the cursor, which is the specified behaviour, so no snapshot transaction is needed.
    - Supports the full view, the manifest, `?ids=` (at most 50) and keyset pages.
    - Leaves out `timestampMs`.
    - Writes `fdapi_access_log` for the full view and `?ids=` responses, which return text.
  - `changes/route.ts`:
    - Events with `seq` greater than the cursor's, up to `limit` (default 100, maximum 500).
    - `hasMore` is computed by fetching `limit + 1` rows.
    - With no new events, it returns the same cursor.
- **Route protection.** `/api/frontdesk` isn't under `/api/studies`, so `requiresAuth` already leaves it open to bearer auth. Add a test that pins this down.
- **`openapi-frontdesk.yaml`**, with a conformance test like the partner one. This is the document to hand to the Front Desk team.
- **Field allowlist.** Each response is built from explicit fields, never by spreading a row, and a test asserts that no forbidden field appears (`first_name`, `email`, `role_description`, `screener_answers`, `recording_url`, provider IDs).

## Phase 5: keys and rollout

1. Apply migration `0034` by hand, first to the shared database.
2. Deploy the code. Existing behaviour is unchanged until someone approves a transcript.
3. Add a key script, following how partner keys are issued: it creates a key, prints the key once, stores its hash, and links it to the chosen studies. **Done:** `npm run frontdesk:key` (`scripts/frontdesk-key.ts`, logic in `src/frontdesk-api/manage-keys.ts`):
   - `--create=<name> --studies=<id>,<id>` creates an `fdk_` key scoped to those studies and prints it once. It refuses a bad or taken name, or an unknown study, before creating anything.
   - `--grant=<name> --studies=...` and `--remove-studies=<name> --studies=...` change a key's scope. A removed study answers `404 study_not_found` from the next request.
   - `--revoke=<name>` revokes a key (`401` from the next request, in preview and production alike).
   - `--list` shows every key, its status and its studies.
   - To replace a key: create a new one, switch Front Desk to it, revoke the old.
   - The repository gained `listScope`, `removeStudy` and `revokeApiKey`, covered by the contract tests.
4. Set `FRONTDESK_INTERVIEW_BASE_URL` in the preview and production environment variables.
5. Approve one interview in a test study. Check `/changes`, `/transcripts`, a withdraw, an edit that withdraws, and a delete that writes `withdrawn`.
6. Send the key and the OpenAPI file to the Front Desk team.

## Decisions

1. **Only admins approve** (`pm_roles.role = 'admin'`), through `requireAdmin`. Approve and withdraw are both admin-only.
2. **What can be approved:** an interview with `status = 'completed'` and any end cause, including `time-limit`, with a non-empty transcript and a saved redacted transcript. Expired and in-progress interviews can't be approved. `fdapi_approve` enforces this.
3. **`anonymization_approved_by` stores the approver's Supabase user ID**, not an email address. The screen looks up the name for display.
4. **Interview links use the app's real route**, `/interview/<token>`, not the `/i/<token>` shown in the requirements. The voice link uses `link_token`, and the text link uses `text_link_token` on the same route.
5. **Expired links still appear.** `interviewUrls` is null only when `status = 'closed'`, not when a study's link has expired.
6. **The audit log is kept for 90 days.** Older `fdapi_access_log` rows are deleted.
7. **Study reports are out of scope.** `generate-study-report.ts` and its automatic redaction aren't affected by this work.

## Final API spec (done)

`src/frontdesk-api/openapi.yaml` is the final spec and the single document for the Front Desk team: endpoints, paging, the step-by-step sync procedure, errors and the rate limit. It includes all the follow-ups below, and tests check every response against it. There is no separate prose spec, so nothing can drift from it.

## Follow-ups for `interviewer-api-requirements.md`

All of these are written into `openapi.yaml`.

- Change the `interviewUrls` example from `https://.../i/<link_token>` to `https://.../interview/<link_token>` (decision 4).
- Say that `interviewUrls` depends only on `status`, so an expired link is still returned (decision 5).
- Add the 90-day retention to the Audit requirement (decision 6).
- Keys start with `fdk_`.
- `?ids=` can't be combined with `view`, `page` or `limit`; a page token goes back with the same `view`.
- A `withdrawn` change has no `version` field.
- Every authenticated request counts against the rate limit, including `400` and `404` answers.
- Every response is `Cache-Control: no-store` and carries `X-Request-Id`.
- If `FRONTDESK_INTERVIEW_BASE_URL` isn't set, the study endpoint answers `500`.
