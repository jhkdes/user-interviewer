import { invalidRequest, jsonResponse } from "./errors";
import { parseLimit, toSecond } from "./query";
import { decodeCursor, encodeCursor } from "./tokens";
import type { FrontDeskRequestContext } from "./with-frontdesk";

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

/**
 * GET /api/frontdesk/studies/{studyId}/changes?cursor=&limit=
 *
 * The events after the cursor (from the beginning without one), oldest
 * first. The returned cursor is the last event's position, or the same
 * position when there's nothing new. One extra row is read to tell whether
 * there's more. Never includes transcript text.
 */
export async function getChanges({ url, studyId, requestId, fdapi }: FrontDeskRequestContext) {
  const rawCursor = url.searchParams.get("cursor");
  const afterSeq = rawCursor === null ? 0 : decodeCursor(rawCursor);
  if (afterSeq === null) return invalidRequest("cursor is not valid.", requestId);

  const limit = parseLimit(url.searchParams.get("limit"), DEFAULT_LIMIT, MAX_LIMIT);
  if (!limit.ok) return invalidRequest(limit.message, requestId);

  const events = await fdapi.listEvents(studyId, afterSeq, limit.value + 1);
  const page = events.slice(0, limit.value);
  const last = page[page.length - 1];

  return jsonResponse(
    {
      cursor: encodeCursor(last ? last.seq : afterSeq),
      hasMore: events.length > limit.value,
      changes: page.map((event) =>
        event.type === "approved"
          ? {
              participantId: event.participantId,
              type: event.type,
              version: event.version,
              at: toSecond(event.at),
            }
          : { participantId: event.participantId, type: event.type, at: toSecond(event.at) },
      ),
    },
    requestId,
  );
}
