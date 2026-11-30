import type { Interview } from "@/domain";
import { describeCallEnd } from "./call-end-label";

/**
 * Marks a voice interview whose call ended before the interviewer wrapped it
 * up: "Call dropped" for a lost connection, a long silence, the participant
 * leaving, or a provider error, and "Time limit reached" for a call the app
 * ended at its hard stop. Interviews that finished normally, and typed ones, show
 * nothing, so existing lists look as they always have.
 */
export function EndCauseBadge({
  interview,
}: {
  interview: Pick<Interview, "endCause" | "endDetail">;
}) {
  if (interview.endCause === "time-limit") {
    return (
      <span
        className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
        title={describeCallEnd(interview) ?? "The time limit was reached"}
      >
        Time limit reached
      </span>
    );
  }
  if (interview.endCause !== "interrupted") return null;

  return (
    <span
      className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800 dark:bg-amber-900 dark:text-amber-200"
      title={describeCallEnd(interview) ?? "The call ended before the interviewer wrapped up"}
    >
      Call dropped
    </span>
  );
}
