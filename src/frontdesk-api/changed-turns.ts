import type { TranscriptEntry } from "@/domain";
import { diffWords, type DiffSegment } from "./word-diff";

export type ChangedTurn = { index: number; speaker: string; segments: DiffSegment[] };

/**
 * The turns the redaction changed, each as a word diff from the original.
 * The redaction editor keeps one redacted turn per original turn, so turns
 * pair by position; if the counts differ the pairing can't be trusted and
 * the answer is null. Runs on the server so the raw transcript stays there:
 * only the changed turns' diffs reach the page.
 */
export function changedTurns(
  original: TranscriptEntry[] | null,
  redacted: TranscriptEntry[] | null,
): ChangedTurn[] | null {
  if (!original || !redacted || original.length !== redacted.length) return null;
  const changed: ChangedTurn[] = [];
  redacted.forEach((turn, index) => {
    const before = original[index].text ?? "";
    const after = turn.text ?? "";
    if (before !== after) {
      changed.push({ index, speaker: turn.speaker, segments: diffWords(before, after) });
    }
  });
  return changed;
}
