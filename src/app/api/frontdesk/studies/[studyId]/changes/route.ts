import { getChanges } from "@/frontdesk-api/changes";
import { withFrontDesk } from "@/frontdesk-api/with-frontdesk";

export const dynamic = "force-dynamic";

/** The Front Desk API's change feed. See src/frontdesk-api/openapi.yaml. */
export const GET = withFrontDesk(getChanges);
