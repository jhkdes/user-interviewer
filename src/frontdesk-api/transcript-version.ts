import { createHash } from "node:crypto";

type VersionedTurn = { speaker?: unknown; text?: unknown };

/** How Postgres's `->>` reads a JSON value: strings as-is, missing or null as SQL null, anything else as its JSON text. */
function asSqlText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * The version of a redacted transcript, the same value as the database's
 * `fdapi_transcript_version` (migration 0034): SHA-256 over the speakers and
 * texts in spoken order, as Postgres prints the jsonb array
 * `[[speaker, text], ...]`. Timestamps and anything else on a turn are left out.
 *
 * Postgres prints jsonb arrays with ", " between elements and escapes strings
 * the way JSON.stringify does (\" \\ \b \f \n \r \t, other control characters
 * as \u00xx), so this builds that text directly. A parity test checks it
 * against the SQL function.
 *
 * Used by the in-memory repository. The Supabase repository asks the database,
 * which is the authority when approving.
 */
export function transcriptVersion(transcript: readonly VersionedTurn[] | null): string | null {
  if (transcript === null) return null;
  const pairs = transcript.map(
    (turn) =>
      `[${JSON.stringify(asSqlText(turn.speaker))}, ${JSON.stringify(asSqlText(turn.text))}]`,
  );
  const text = `[${pairs.join(", ")}]`;
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}
