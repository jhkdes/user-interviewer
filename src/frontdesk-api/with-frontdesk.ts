import type { FdapiApiKey } from "@/domain";
import type { FdapiRepository } from "@/repositories/fdapi-repository";
import { getFdapiRepository } from "@/repositories/get-fdapi-repository";
import { authenticateFrontDesk } from "./authenticate";
import { errorResponse, requestIdFor, studyNotFound } from "./errors";
import { isUuid } from "./query";

export interface FrontDeskRequestContext {
  request: Request;
  url: URL;
  key: FdapiApiKey;
  /** In the key's scope, so it exists. */
  studyId: string;
  requestId: string;
  fdapi: FdapiRepository;
}

/**
 * Wraps a Front Desk API route (`/api/frontdesk/studies/{studyId}/...`). In
 * order:
 *
 * 1. Authenticates the key: `401` for a missing, unknown or revoked key.
 * 2. Takes a rate-limit token: `429` with `Retry-After` when the key's bucket
 *    (burst 30, 2 a second) is empty.
 * 3. Checks the study is in the key's scope: `404 study_not_found` otherwise,
 *    with one identical body whether the ID is malformed, unknown or out of
 *    scope. A deleted study drops out of every scope with its rows.
 *
 * Any unexpected error becomes `500 internal`, never a `404`: Front Desk
 * treats `study_not_found` as final. Logs one line per request with the
 * request ID, key name, method, path and status, never the key itself.
 */
export function withFrontDesk(handler: (context: FrontDeskRequestContext) => Promise<Response>) {
  return async (request: Request, route: { params: { studyId: string } }): Promise<Response> => {
    const requestId = requestIdFor(request);
    const startedAt = Date.now();
    const url = new URL(request.url);
    let keyName = "-";
    let response: Response;

    try {
      const fdapi = getFdapiRepository();
      const key = await authenticateFrontDesk(request, fdapi);
      if (!key) {
        response = errorResponse("unauthorized", "Missing or invalid API key.", 401, requestId, {
          "WWW-Authenticate": "Bearer",
        });
      } else {
        keyName = key.name;
        const retryAfter = await fdapi.takeRateLimitToken(key.id);
        const studyId = route.params.studyId;
        if (retryAfter > 0) {
          response = errorResponse(
            "rate_limited",
            `Too many requests. Try again in ${retryAfter} seconds.`,
            429,
            requestId,
            { "Retry-After": String(retryAfter) },
          );
        } else if (!isUuid(studyId) || !(await fdapi.isStudyInScope(key.id, studyId))) {
          response = studyNotFound(requestId);
        } else {
          response = await handler({ request, url, key, studyId, requestId, fdapi });
        }
      }
    } catch (error) {
      console.error(`[frontdesk-api] ${requestId} unhandled error:`, error);
      response = errorResponse("internal", "Something went wrong.", 500, requestId);
    }

    console.log(
      `[frontdesk-api] ${requestId} ${keyName} ${request.method} ${url.pathname} -> ${response.status} (${Date.now() - startedAt}ms)`,
    );
    return response;
  };
}
