import { NextResponse } from "next/server";
import { requireAdminContext } from "@/pm-auth/require-admin";
import { getFdapiRepository } from "@/repositories/get-fdapi-repository";
import { getInterviewRepository } from "@/repositories/get-interview-repository";

export const dynamic = "force-dynamic";

async function interviewInStudy(studyId: string, interviewId: string) {
  const interview = await getInterviewRepository().getById(interviewId);
  return interview && interview.studyId === studyId ? interview : null;
}

const NOT_FOUND = () => NextResponse.json({ error: "Interview not found" }, { status: 404 });

/**
 * Approves the interview's saved redacted transcript for Front Desk. Admin
 * only. The body carries `expectedVersion`, the version of the text the admin
 * reviewed: if the saved text has changed since, nothing is approved and the
 * answer is `409` with the current version.
 *
 * Answers `200 { outcome: "approved" | "already-approved", participantId, version }`,
 * `409 { error, version }` (the text changed), `422 { error }` (not eligible)
 * or `404`.
 */
export async function POST(
  request: Request,
  { params }: { params: { id: string; interviewId: string } },
) {
  const admin = await requireAdminContext();
  if (!admin.ok) return admin.response;

  const body = (await request.json().catch(() => null)) as { expectedVersion?: unknown } | null;
  if (!body || typeof body.expectedVersion !== "string" || body.expectedVersion === "") {
    return NextResponse.json({ error: "expectedVersion is required" }, { status: 400 });
  }

  if (!(await interviewInStudy(params.id, params.interviewId))) return NOT_FOUND();

  const result = await getFdapiRepository().approve(
    params.interviewId,
    admin.ctx.userId,
    body.expectedVersion,
  );

  switch (result.outcome) {
    case "approved":
    case "already-approved":
      return NextResponse.json(result);
    case "version-mismatch":
      return NextResponse.json(
        {
          error:
            "The saved redacted transcript changed after this page was loaded. Reload and review it again.",
          version: result.version,
        },
        { status: 409 },
      );
    case "not-eligible":
      return NextResponse.json(
        {
          error:
            "Only a completed interview with a saved redacted transcript can be approved for Front Desk.",
        },
        { status: 422 },
      );
    case "not-found":
      return NOT_FOUND();
  }
}

/**
 * Withdraws the interview's Front Desk approval. Admin only. Front Desk stops
 * serving the transcript within a minute. Withdrawing an interview that isn't
 * approved changes nothing.
 *
 * Answers `200 { outcome: "withdrawn", participantId }`,
 * `200 { outcome: "not-approved" }` or `404`.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: { id: string; interviewId: string } },
) {
  const admin = await requireAdminContext();
  if (!admin.ok) return admin.response;

  if (!(await interviewInStudy(params.id, params.interviewId))) return NOT_FOUND();

  const result = await getFdapiRepository().withdraw(params.interviewId);
  if (result.outcome === "not-found") return NOT_FOUND();
  return NextResponse.json(result);
}
