"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { reviewProperNouns } from "@/proper-nouns/review";
import type { ProperNoun, ProperNounKind, ProperNounReview } from "@/proper-nouns/types";

type Loaded = { nouns: ProperNoun[]; originalTexts: Array<string | null> };
export type ProperNounsState =
  { status: "loading" } | { status: "error"; retry: () => void } | ({ status: "ready" } & Loaded);

/** Fetches the interview's proper nouns. The first request for an interview runs detection, which takes a few seconds. */
export function useProperNouns(studyId: string, interviewId: string): ProperNounsState {
  const [state, setState] = useState<ProperNounsState>({ status: "loading" });

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const res = await fetch(`/api/studies/${studyId}/interviews/${interviewId}/proper-nouns`);
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as Partial<Loaded> | null;
      if (!Array.isArray(body?.nouns) || !Array.isArray(body?.originalTexts)) {
        throw new Error("Unexpected response");
      }
      setState({ status: "ready", nouns: body.nouns, originalTexts: body.originalTexts });
    } catch {
      setState({ status: "error", retry: () => void load() });
    }
  }, [studyId, interviewId]);

  useEffect(() => {
    void load();
  }, [load]);

  return state;
}

/** The review for `texts`, the redacted turns as they stand; null until the nouns have loaded. */
export function useProperNounReview(
  state: ProperNounsState,
  texts: string[] | null,
): ProperNounReview[] | null {
  return useMemo(
    () =>
      state.status === "ready" ? reviewProperNouns(state.nouns, state.originalTexts, texts) : null,
    [state, texts],
  );
}

const KIND_LABEL: Record<ProperNounKind, string> = {
  person: "Person",
  company: "Company",
  product: "Product",
  other: "Other",
};

/**
 * Lists the proper nouns found in the original transcript and, for each, what
 * it became in the redacted text. A name left as is is highlighted. When one
 * name was handled differently in different places, each version is listed
 * with its count.
 */
export function ProperNounList({
  state,
  reviews,
}: {
  state: ProperNounsState;
  reviews: ProperNounReview[] | null;
}) {
  return (
    <details open className="text-sm">
      <summary className="cursor-pointer text-neutral-600 dark:text-neutral-400">
        Proper nouns in the original transcript
        {reviews && ` (${reviews.length})`}
      </summary>
      <div className="mt-2">
        {state.status === "loading" && (
          <p className="text-neutral-500">
            Finding proper nouns… (the first time takes a few seconds)
          </p>
        )}
        {state.status === "error" && (
          <p className="text-red-600 dark:text-red-400">
            Couldn&apos;t find the proper nouns.{" "}
            <button type="button" onClick={state.retry} className="underline">
              Try again
            </button>
          </p>
        )}
        {reviews && reviews.length === 0 && <p className="text-neutral-500">None found.</p>}
        {reviews && reviews.length > 0 && (
          <>
            <table className="w-full text-left">
              <thead className="text-xs text-neutral-500 dark:text-neutral-400">
                <tr>
                  <th className="py-1 pr-3 font-medium">Original</th>
                  <th className="py-1 pr-3 font-medium">Type</th>
                  <th className="py-1 font-medium">In the redacted transcript</th>
                </tr>
              </thead>
              <tbody>
                {reviews.map((review) => (
                  <tr
                    key={review.text}
                    className="border-t border-neutral-200 align-top dark:border-neutral-800"
                  >
                    <td className="py-1 pr-3">
                      {review.text}
                      {review.occurrences > 1 && (
                        <span className="text-neutral-400"> ×{review.occurrences}</span>
                      )}
                    </td>
                    <td className="py-1 pr-3 text-neutral-500">{KIND_LABEL[review.kind]}</td>
                    <td className="py-1">
                      <Outcomes review={review} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-neutral-400">
              Found by AI, which can miss names. Read the transcript too.
            </p>
          </>
        )}
      </div>
    </details>
  );
}

function Outcomes({ review }: { review: ProperNounReview }) {
  if (!review.outcomes) return <span className="text-neutral-400">Can&apos;t tell</span>;
  const several = review.outcomes.length > 1;
  return (
    <ul className="space-y-0.5">
      {review.outcomes.map((outcome) => (
        <li key={outcome.shownAs}>
          {outcome.replaced ? (
            outcome.shownAs || <span className="text-neutral-400">(deleted)</span>
          ) : (
            <span className="rounded bg-amber-100 px-1 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              {outcome.shownAs} (not replaced)
            </span>
          )}
          {several && <span className="text-neutral-400"> ×{outcome.count}</span>}
        </li>
      ))}
    </ul>
  );
}
