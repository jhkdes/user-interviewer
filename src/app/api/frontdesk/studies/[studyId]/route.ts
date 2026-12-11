import { getStudy } from "@/frontdesk-api/study";
import { withFrontDesk } from "@/frontdesk-api/with-frontdesk";

export const dynamic = "force-dynamic";

/** The Front Desk API's study endpoint. See src/frontdesk-api/openapi.yaml. */
export const GET = withFrontDesk(getStudy);
