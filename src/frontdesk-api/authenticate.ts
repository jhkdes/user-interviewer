import { timingSafeEqual } from "node:crypto";
import type { FdapiApiKey } from "@/domain";
import type { FdapiRepository } from "@/repositories/fdapi-repository";
import { hashApiKey } from "./api-key";

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

/**
 * The Front Desk API key behind `Authorization: Bearer <key>`, or null for a
 * missing, unknown or revoked key (the caller answers all three with the same
 * `401`). The hash is compared with every key's in constant time and without
 * stopping early, as for partner keys. There are only a few keys.
 */
export async function authenticateFrontDesk(
  request: Request,
  repository: FdapiRepository,
): Promise<FdapiApiKey | null> {
  const key = bearerToken(request);
  if (!key) return null;

  const presented = Buffer.from(hashApiKey(key), "hex");
  let match: FdapiApiKey | null = null;
  for (const candidate of await repository.listApiKeys()) {
    const stored = Buffer.from(candidate.keyHash, "hex");
    if (stored.length === presented.length && timingSafeEqual(stored, presented)) match = candidate;
  }
  return match && !match.revokedAt ? match : null;
}
