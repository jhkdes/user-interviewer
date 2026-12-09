import { NextResponse } from "next/server";
import { getLLMProvider } from "@/llm";
import { requireAdminContext } from "@/pm-auth/require-admin";
import { detectProperNouns } from "@/proper-nouns/detect";
import { findOccurrences } from "@/proper-nouns/review";
import { getInterviewRepository } from "@/repositories/get-interview-repository";
import { getProperNounRepository } from "@/repositories/get-proper-noun-repository";

export const dynamic = "force-dynamic";

/**
 * The proper nouns in the interview's original transcript, for the redaction
 * review screens. Admin only. Detected by the LLM on the first request and
 * saved, once the interview is completed, so later requests are instant.
 *
 * Answers `200 { nouns, originalTexts }`. `originalTexts` has one entry per
 * turn of the original transcript: the turn's text when it contains one of
 * the nouns, otherwise null. The page diffs those turns against the redacted
 * text to show what each noun became. `502` if detection fails.
 */
export async function GET(
  _request: Request,
  { params }: { params: { id: string; interviewId: string } },
) {
  const admin = await requireAdminContext();
  if (!admin.ok) return admin.response;

  const interview = await getInterviewRepository().getById(params.interviewId);
  if (!interview || interview.studyId !== params.id) {
    return NextResponse.json({ error: "Interview not found" }, { status: 404 });
  }
  const transcript = interview.transcript ?? [];
  if (transcript.length === 0) return NextResponse.json({ nouns: [], originalTexts: [] });

  const repository = getProperNounRepository();
  let nouns = await repository.get(interview.id);
  if (!nouns) {
    try {
      nouns = await detectProperNouns(getLLMProvider(), transcript, interview.firstName);
    } catch (error) {
      console.error("Proper noun detection failed", error);
      return NextResponse.json({ error: "Couldn't detect proper nouns." }, { status: 502 });
    }
    // The original transcript is final only once the interview is complete.
    if (interview.status === "completed") await repository.save(interview.id, nouns);
  }

  const found = nouns;
  const originalTexts = transcript.map((turn) => {
    const text = turn.text ?? "";
    return found.some((n) => findOccurrences(text, n.text).length > 0) ? text : null;
  });
  return NextResponse.json({ nouns: found, originalTexts });
}
