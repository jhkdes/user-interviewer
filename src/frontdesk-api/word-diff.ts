export type DiffSegment = { type: "same" | "removed" | "added"; text: string };

/** Splits into words and the whitespace after them, so joining the pieces gives back the original text. */
function tokenize(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

/** Merges neighbouring segments of the same type. */
function merge(segments: DiffSegment[]): DiffSegment[] {
  const merged: DiffSegment[] = [];
  for (const segment of segments) {
    const last = merged[merged.length - 1];
    if (last && last.type === segment.type) last.text += segment.text;
    else merged.push({ ...segment });
  }
  return merged;
}

/**
 * A word-level diff of `before` and `after` (longest common subsequence of
 * words). Joining the `same` and `removed` segments gives `before`; joining
 * the `same` and `added` segments gives `after`. Used to show an admin what
 * redaction changed in a turn before they approve it for Front Desk.
 *
 * Quadratic in the number of words, which is fine for one interview turn.
 */
export function diffWords(before: string, after: string): DiffSegment[] {
  const a = tokenize(before);
  const b = tokenize(after);

  // lcs[i][j] = length of the longest common subsequence of a[i..] and b[j..].
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const segments: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      segments.push({ type: "same", text: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      segments.push({ type: "removed", text: a[i++] });
    } else {
      segments.push({ type: "added", text: b[j++] });
    }
  }
  while (i < a.length) segments.push({ type: "removed", text: a[i++] });
  while (j < b.length) segments.push({ type: "added", text: b[j++] });
  return merge(segments);
}
