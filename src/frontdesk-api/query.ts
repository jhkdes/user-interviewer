import { PARTICIPANT_ID } from "./tokens";

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

/** `?limit=`: absent gives the default; otherwise a whole number from 1 to `max`. */
export function parseLimit(raw: string | null, fallback: number, max: number): Parsed<number> {
  if (raw === null) return { ok: true, value: fallback };
  if (!/^[0-9]{1,6}$/.test(raw) || Number(raw) < 1 || Number(raw) > max) {
    return { ok: false, message: `limit must be a whole number from 1 to ${max}.` };
  }
  return { ok: true, value: Number(raw) };
}

export const MAX_IDS = 50;

/** `?ids=P1,P3`: one to 50 participant IDs, comma-separated. Duplicates are ignored. */
export function parseIds(raw: string): Parsed<string[]> {
  const ids = raw.split(",").map((id) => id.trim());
  if (ids.some((id) => !PARTICIPANT_ID.test(id))) {
    return {
      ok: false,
      message: "ids must be a comma-separated list of participant IDs such as P1,P3.",
    };
  }
  const unique = [...new Set(ids)];
  if (unique.length > MAX_IDS) {
    return { ok: false, message: `ids may list at most ${MAX_IDS} participant IDs.` };
  }
  return { ok: true, value: unique };
}

/** An instant to the second, e.g. `2026-12-05T10:00:00Z`. */
export function toSecond(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, "Z");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}
