import { getTranscripts } from "@/frontdesk-api/transcripts";
import { withFrontDesk } from "@/frontdesk-api/with-frontdesk";

export const dynamic = "force-dynamic";

/** The Front Desk API's approved transcripts. See src/frontdesk-api/openapi.yaml. */
export const GET = withFrontDesk(getTranscripts);
