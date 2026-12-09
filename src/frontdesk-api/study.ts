import type { Study } from "@/domain";
import { getStudyRepository } from "@/repositories/get-study-repository";
import { errorResponse, jsonResponse, studyNotFound } from "./errors";
import type { FrontDeskRequestContext } from "./with-frontdesk";

/**
 * The base of the interview links Front Desk shows: always the production
 * interviewer domain, in preview too, so a tester following a link from
 * preview Front Desk can't create test interviews in a real study.
 */
export function interviewBaseUrl(): string | null {
  return process.env.FRONTDESK_INTERVIEW_BASE_URL?.trim().replace(/\/+$/, "") || null;
}

/** Null when the study is closed. An expired link is still returned: only `status` decides. */
export function interviewUrls(study: Study, baseUrl: string) {
  if (study.status === "closed") return null;
  return {
    voice: `${baseUrl}/interview/${study.linkToken}`,
    text: study.textLinkToken ? `${baseUrl}/interview/${study.textLinkToken}` : null,
  };
}

/** GET /api/frontdesk/studies/{studyId}: what Front Desk's landing page needs. */
export async function getStudy({ studyId, requestId, fdapi }: FrontDeskRequestContext) {
  const baseUrl = interviewBaseUrl();
  if (!baseUrl) {
    console.error("[frontdesk-api] FRONTDESK_INTERVIEW_BASE_URL is not set");
    return errorResponse("internal", "Something went wrong.", 500, requestId);
  }

  const [study, approvedTranscriptCount] = await Promise.all([
    getStudyRepository().getById(studyId),
    fdapi.countApproved(studyId),
  ]);
  if (!study) return studyNotFound(requestId);

  return jsonResponse(
    {
      studyId: study.id,
      title: study.title,
      researchTopic: study.researchTopic,
      status: study.status,
      interviewUrls: interviewUrls(study, baseUrl),
      approvedTranscriptCount,
    },
    requestId,
  );
}
