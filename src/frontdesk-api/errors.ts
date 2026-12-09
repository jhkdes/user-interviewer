export { requestIdFor } from "@/partner-api/errors";

export type FrontDeskErrorCode =
  | "unauthorized"
  | "study_not_found"
  | "invalid_request"
  | "rate_limited"
  | "internal";

const BASE_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };

/**
 * The Front Desk API's one error shape: `{ "error": { "code", "message" } }`.
 * `study_not_found` is final for Front Desk (it drops the study's cache), so
 * it is used only for a study that is unknown or out of the key's scope;
 * temporary failures are always `5xx`.
 */
export function errorResponse(
  code: FrontDeskErrorCode,
  message: string,
  status: number,
  requestId: string,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { ...BASE_HEADERS, "X-Request-Id": requestId, ...headers },
  });
}

export function jsonResponse(body: unknown, requestId: string): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { ...BASE_HEADERS, "X-Request-Id": requestId },
  });
}

/** The one `404` for a study that is unknown, out of scope or not a valid ID: identical in every case. */
export function studyNotFound(requestId: string): Response {
  return errorResponse("study_not_found", "Study not found.", 404, requestId);
}

export function invalidRequest(message: string, requestId: string): Response {
  return errorResponse("invalid_request", message, 400, requestId);
}
