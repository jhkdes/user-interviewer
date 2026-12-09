/**
 * The Front Desk API's cursor and page tokens. Both are base64url JSON with a
 * version field, so the encoding can change later; callers treat them as
 * opaque. They aren't signed: tampering with one only moves the caller's own
 * position, and the study scope is checked on every request.
 *
 * - cursor: `{ v: 1, seq }`, a position in the study's change feed.
 * - page token: `{ v: 1, seq, after }`, the cursor taken before the first
 *   page plus the last participant ID returned (keyset pagination).
 */

/** A participant ID as the API hands them out: `P` and a number. */
export const PARTICIPANT_ID = /^P[1-9][0-9]{0,8}$/;

const MAX_TOKEN_LENGTH = 512;

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decode(token: string): Record<string, unknown> | null {
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isSeq(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function encodeCursor(seq: number): string {
  return encode({ v: 1, seq });
}

/** The seq inside a cursor, or null if it isn't one. */
export function decodeCursor(token: string): number | null {
  const value = decode(token);
  return value && value.v === 1 && isSeq(value.seq) && Object.keys(value).length === 2
    ? value.seq
    : null;
}

export interface PagePosition {
  seq: number;
  after: string;
}

export function encodePageToken({ seq, after }: PagePosition): string {
  return encode({ v: 1, seq, after });
}

/** The position inside a page token, or null if it isn't one. */
export function decodePageToken(token: string): PagePosition | null {
  const value = decode(token);
  if (!value || value.v !== 1 || !isSeq(value.seq) || Object.keys(value).length !== 3) return null;
  return typeof value.after === "string" && PARTICIPANT_ID.test(value.after)
    ? { seq: value.seq, after: value.after }
    : null;
}
