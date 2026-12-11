"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ChangedTurn } from "@/frontdesk-api/changed-turns";
import { unreplacedPeople } from "@/proper-nouns/review";
import { ProperNounList, useProperNounReview, useProperNouns } from "./proper-noun-list";

export type FrontDeskPanelStatus =
  | { kind: "approved"; participantId: string; approvedAt: string }
  | { kind: "withdrawn"; participantId: string }
  | { kind: "not-approved" };

/**
 * Approve or withdraw this interview for Front Desk. Sits on the export page,
 * above the saved redacted transcript, so the admin approves exactly the text
 * they can see: the POST carries that text's `savedVersion`, and the server
 * refuses if the saved text has changed since the page loaded. Hidden from
 * print.
 */
export function FrontDeskPanel({
  studyId,
  interviewId,
  status,
  savedVersion,
  blocker,
  changedTurns,
  redactedTexts,
}: {
  studyId: string;
  interviewId: string;
  status: FrontDeskPanelStatus;
  savedVersion: string;
  blocker: string | null;
  changedTurns: ChangedTurn[] | null;
  /** The saved redacted turns, to show what each proper noun became. */
  redactedTexts: string[];
}) {
  const router = useRouter();
  const properNouns = useProperNouns(studyId, interviewId);
  const reviews = useProperNounReview(properNouns, redactedTexts);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/studies/${studyId}/interviews/${interviewId}/frontdesk-approval`;

  async function send(init: RequestInit, fallbackError: string) {
    setSubmitting(true);
    setError(null);
    const res = await fetch(url, init);
    setSubmitting(false);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? fallbackError);
    }
    router.refresh();
  }

  function approve() {
    const people = reviews ? unreplacedPeople(reviews) : [];
    const warning =
      people.length > 0
        ? `\n\nWarning: these names are not replaced everywhere: ${people.join(", ")}.`
        : "";
    if (
      !confirm(
        `Approve this redacted transcript for Front Desk? Site visitors will be able to read quotes from it, attributed only to a participant ID.${warning}`,
      )
    ) {
      return;
    }
    void send(
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedVersion: savedVersion }),
      },
      "Failed to approve.",
    );
  }

  function withdraw() {
    if (
      !confirm("Withdraw this transcript from Front Desk? It stops being served within a minute.")
    ) {
      return;
    }
    void send({ method: "DELETE" }, "Failed to withdraw.");
  }

  const button = "rounded px-4 py-1.5 text-sm disabled:opacity-50";

  return (
    <section className="print:hidden mb-6 rounded border border-neutral-200 p-4 dark:border-neutral-800">
      <h2 className="font-semibold">Front Desk</h2>

      <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
        {status.kind === "approved" &&
          `Approved as ${status.participantId} on ${new Date(status.approvedAt).toLocaleString()}. Front Desk can quote this redacted transcript.`}
        {status.kind === "withdrawn" &&
          `Withdrawn. Front Desk no longer serves this transcript. Approving again publishes it as ${status.participantId}.`}
        {status.kind === "not-approved" && "Not approved. Front Desk can't see this interview."}
      </p>

      <div className="mt-3 flex gap-2">
        {status.kind === "approved" ? (
          <button
            type="button"
            onClick={withdraw}
            disabled={submitting}
            className={`${button} border border-red-300 text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950`}
          >
            {submitting ? "Withdrawing…" : "Withdraw from Front Desk"}
          </button>
        ) : (
          <button
            type="button"
            onClick={approve}
            disabled={submitting || blocker !== null}
            className={`${button} bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200`}
          >
            {submitting ? "Approving…" : "Approve for Front Desk"}
          </button>
        )}
      </div>

      {status.kind !== "approved" && blocker && (
        <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">{blocker}</p>
      )}
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="mt-3">
        <ProperNounList state={properNouns} reviews={reviews} />
      </div>

      {changedTurns && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-neutral-600 dark:text-neutral-400">
            Changes from the original transcript ({changedTurns.length}{" "}
            {changedTurns.length === 1 ? "turn" : "turns"})
          </summary>
          {changedTurns.length === 0 ? (
            <p className="mt-2 text-neutral-500">No turns were changed.</p>
          ) : (
            <ol className="mt-2 space-y-2">
              {changedTurns.map((turn) => (
                <li key={turn.index}>
                  <span className="font-medium">
                    {turn.speaker === "interviewer" ? "Interviewer" : "Participant"}:
                  </span>{" "}
                  {turn.segments.map((seg, i) =>
                    seg.type === "same" ? (
                      <span key={i}>{seg.text}</span>
                    ) : seg.type === "removed" ? (
                      <del
                        key={i}
                        className="bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                      >
                        {seg.text}
                      </del>
                    ) : (
                      <ins
                        key={i}
                        className="bg-green-100 text-green-800 no-underline dark:bg-green-950 dark:text-green-300"
                      >
                        {seg.text}
                      </ins>
                    ),
                  )}
                </li>
              ))}
            </ol>
          )}
        </details>
      )}
    </section>
  );
}
