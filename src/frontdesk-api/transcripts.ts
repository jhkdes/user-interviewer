import type { FdapiApprovedTranscript, FdapiManifestEntry } from "@/domain";
import { invalidRequest, jsonResponse } from "./errors";
import { parseIds, parseLimit, toSecond } from "./query";
import { decodePageToken, encodeCursor, encodePageToken } from "./tokens";
import type { FrontDeskRequestContext } from "./with-frontdesk";

const FULL = { fallback: 25, max: 50 };
const MANIFEST = { fallback: 1000, max: 1000 };

function manifestEntry(t: FdapiManifestEntry) {
  return { participantId: t.participantId, version: t.version, approvedAt: toSecond(t.approvedAt) };
}

function fullEntry(t: FdapiApprovedTranscript) {
  return {
    ...manifestEntry(t),
    turns: t.turns.map((turn) => ({ speaker: turn.speaker, text: turn.text })),
  };
}

/**
 * GET /api/frontdesk/studies/{studyId}/transcripts
 *
 * The study's currently approved transcripts, ordered by participant ID as a
 * string. Three forms:
 *
 * - full (default): with turns, `limit` 1 to 50 (default 25), paged with
 *   `page` tokens;
 * - `?view=manifest`: without turns, `limit` 1 to 1,000 (default 1,000);
 * - `?ids=P1,P3`: with turns, only those IDs (at most 50), never paged.
 *   Unknown or unapproved IDs are left out.
 *
 * `cursor` is the change feed's head, read *before* the rows: anything
 * committed between the two reads is reported by /changes after it. Every
 * page of one read carries the first page's cursor, inside the page token.
 * Responses that return text are written to the audit log.
 *
 * Relies on Supabase's row cap (1,000 by default) being at least the
 * manifest's maximum `limit`, which it is.
 */
export async function getTranscripts(context: FrontDeskRequestContext) {
  const { url, studyId, requestId, fdapi, key } = context;
  const params = url.searchParams;
  const view = params.get("view");
  if (view !== null && view !== "manifest") {
    return invalidRequest('view must be "manifest" or left out.', requestId);
  }

  const rawIds = params.get("ids");
  if (rawIds !== null) {
    if (view !== null || params.has("page") || params.has("limit")) {
      return invalidRequest("ids can't be combined with view, page or limit.", requestId);
    }
    const ids = parseIds(rawIds);
    if (!ids.ok) return invalidRequest(ids.message, requestId);

    const seq = await fdapi.getHeadSeq(studyId);
    const transcripts = await fdapi.listApproved(studyId, { ids: ids.value });
    await fdapi.logAccess({
      keyId: key.id,
      studyId,
      endpoint: "transcripts?ids",
      versions: transcripts.map((t) => ({ participantId: t.participantId, version: t.version })),
    });
    return jsonResponse(
      { cursor: encodeCursor(seq), nextPage: null, transcripts: transcripts.map(fullEntry) },
      requestId,
    );
  }

  const bounds = view === "manifest" ? MANIFEST : FULL;
  const limit = parseLimit(params.get("limit"), bounds.fallback, bounds.max);
  if (!limit.ok) return invalidRequest(limit.message, requestId);

  const rawPage = params.get("page");
  const position = rawPage === null ? null : decodePageToken(rawPage);
  if (rawPage !== null && position === null) return invalidRequest("page is not valid.", requestId);

  // Head first, then rows (see above). A later page reuses the first page's head.
  const seq = position ? position.seq : await fdapi.getHeadSeq(studyId);
  const options = { afterParticipantId: position?.after, limit: limit.value };

  const page =
    view === "manifest"
      ? await fdapi.listManifest(studyId, options)
      : await fdapi.listApproved(studyId, options);
  // Whether anything follows is a separate one-row read rather than asking
  // for limit + 1 rows: Supabase caps a query at 1,000 rows, the manifest's
  // own maximum, so a 1,001st row would be silently cut off.
  const last = page.length === limit.value ? page[page.length - 1].participantId : null;
  const more =
    last !== null &&
    (await fdapi.listManifest(studyId, { afterParticipantId: last, limit: 1 })).length > 0;
  const nextPage = more ? encodePageToken({ seq, after: last }) : null;

  if (view === "manifest") {
    return jsonResponse(
      { cursor: encodeCursor(seq), nextPage, transcripts: page.map(manifestEntry) },
      requestId,
    );
  }

  const full = page as FdapiApprovedTranscript[];
  await fdapi.logAccess({
    keyId: key.id,
    studyId,
    endpoint: "transcripts",
    versions: full.map((t) => ({ participantId: t.participantId, version: t.version })),
  });
  return jsonResponse(
    { cursor: encodeCursor(seq), nextPage, transcripts: full.map(fullEntry) },
    requestId,
  );
}
