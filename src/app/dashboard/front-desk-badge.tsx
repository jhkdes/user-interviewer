import type { Interview } from "@/domain";
import { frontDeskStatus } from "@/frontdesk-api/approval-status";

/**
 * Marks an interview approved for Front Desk ("Front Desk · P3"), or one whose
 * approval was withdrawn. Interviews never approved show nothing.
 */
export function FrontDeskBadge({ interview }: { interview: Pick<Interview, "anonymization"> }) {
  const status = frontDeskStatus(interview);
  if (status.kind === "not-approved") return null;

  if (status.kind === "approved") {
    return (
      <span
        className="rounded-full bg-teal-100 px-2 py-0.5 text-teal-800 dark:bg-teal-900 dark:text-teal-200"
        title={`Approved for Front Desk as ${status.participantId}`}
      >
        Front Desk · {status.participantId}
      </span>
    );
  }

  return (
    <span
      className="rounded-full bg-neutral-200 px-2 py-0.5 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
      title={`Withdrawn from Front Desk (was ${status.participantId})`}
    >
      Front Desk withdrawn
    </span>
  );
}
