import { randomBytes } from "node:crypto";
export { hashApiKey } from "@/partner-api/api-key";

/** Every Front Desk API key starts with this, so a leaked one is recognizable, and it can't be mistaken for a partner key (`uip_`). */
export const FRONTDESK_KEY_PREFIX = "fdk_";

/** A new key: the prefix plus 256 random bits. Shown once; only its SHA-256 hash is stored. */
export function generateFrontDeskKey(): string {
  return `${FRONTDESK_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
}
