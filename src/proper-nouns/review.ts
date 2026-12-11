import { diffWords, type DiffSegment } from "@/frontdesk-api/word-diff";
import type { ProperNoun, ProperNounKind, ProperNounOutcome, ProperNounReview } from "./types";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Matches `text` as a whole word, ignoring case: "Jay" matches "jay," but not
 * "Jaylen". Letters and digits on either side mean it's part of a longer word.
 * Works for names that start or end with punctuation ("C++", ".NET"), where
 * `\b` wouldn't.
 */
export function wholeWordPattern(text: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(text)}(?![\\p{L}\\p{N}_])`, "giu");
}

/** Character ranges `[start, end)` where `text` appears in `turn` as a whole word. */
export function findOccurrences(turn: string, text: string): Array<[number, number]> {
  return Array.from(turn.matchAll(wholeWordPattern(text)), (m) => [
    m.index!,
    m.index! + m[0].length,
  ]);
}

function commonPrefixLength(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

function commonSuffixLength(a: string, b: string, max: number): number {
  let n = 0;
  while (n < max && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/** A `same` segment, or a run of removed/added segments (one change). */
type Unit = { kind: "same"; text: string } | { kind: "change"; removed: string; added: string };

function toUnits(segments: DiffSegment[]): Unit[] {
  const units: Unit[] = [];
  for (const segment of segments) {
    const last = units[units.length - 1];
    if (segment.type === "same") {
      units.push({ kind: "same", text: segment.text });
    } else if (last && last.kind === "change") {
      if (segment.type === "removed") last.removed += segment.text;
      else last.added += segment.text;
    } else {
      units.push({
        kind: "change",
        removed: segment.type === "removed" ? segment.text : "",
        added: segment.type === "added" ? segment.text : "",
      });
    }
  }
  return units;
}

/**
 * What stands in the redacted text where the original's `[start, end)` was.
 *
 * Walks the word diff of the two turns. Unchanged words map to themselves.
 * In a changed run, the characters both sides share at the start and end
 * (usually punctuation and spaces, as in "Acme." to "[Company].") count as
 * unchanged, and the rest of the original maps to the rest of the
 * replacement. So "Acme" in "at Acme." maps to "[Company]".
 */
export function redactedTextAt(
  original: string,
  redacted: string,
  start: number,
  end: number,
): string {
  let out = "";
  let pos = 0;
  const keep = (from: number, to: number) => {
    const a = Math.max(from, start);
    const b = Math.min(to, end);
    if (a < b) out += original.slice(a, b);
  };

  for (const unit of toUnits(diffWords(original, redacted))) {
    if (unit.kind === "same") {
      keep(pos, pos + unit.text.length);
      pos += unit.text.length;
      continue;
    }
    const { removed, added } = unit;
    const prefix = commonPrefixLength(removed, added);
    const suffix = commonSuffixLength(
      removed,
      added,
      Math.min(removed.length, added.length) - prefix,
    );
    const coreStart = pos + prefix;
    const coreEnd = pos + removed.length - suffix;
    const core = added.slice(prefix, added.length - suffix);

    keep(pos, coreStart);
    const touchesCore =
      coreStart < coreEnd
        ? coreStart < end && coreEnd > start // the replaced characters overlap the span
        : coreStart > start && coreStart < end; // a pure insertion inside the span
    if (touchesCore) out += core;
    keep(coreEnd, pos + removed.length);
    pos += removed.length;
  }
  return out.trim();
}

const KIND_ORDER: Record<ProperNounKind, number> = { person: 0, company: 1, product: 2, other: 3 };

/**
 * For each proper noun found in the original transcript: how often it
 * appears, and what each appearance became in the redacted text. Turns pair
 * by position, as the redaction editor keeps one redacted turn per original
 * turn. If they can't be paired, outcomes are null.
 *
 * `originalTexts` may hold null for turns the caller left out (turns that
 * contain none of the nouns). Nouns that don't appear anywhere are dropped.
 * Sorted people first, then companies, products and others, each in order of
 * first appearance.
 */
export function reviewProperNouns(
  nouns: ProperNoun[],
  originalTexts: Array<string | null>,
  redactedTexts: string[] | null,
): ProperNounReview[] {
  const paired = redactedTexts !== null && redactedTexts.length === originalTexts.length;
  const reviews: Array<ProperNounReview & { first: number }> = [];

  for (const noun of nouns) {
    let occurrences = 0;
    let first = Infinity;
    const outcomes = new Map<string, ProperNounOutcome>();

    originalTexts.forEach((original, turn) => {
      if (original === null) return;
      for (const [start, end] of findOccurrences(original, noun.text)) {
        occurrences++;
        first = Math.min(first, turn * 1e6 + start);
        if (!paired) continue;
        const shownAs = redactedTextAt(original, redactedTexts[turn], start, end);
        const existing = outcomes.get(shownAs);
        if (existing) existing.count++;
        else
          outcomes.set(shownAs, {
            shownAs,
            replaced: shownAs !== original.slice(start, end),
            count: 1,
          });
      }
    });

    if (occurrences > 0) {
      reviews.push({
        text: noun.text,
        kind: noun.kind,
        occurrences,
        outcomes: paired ? [...outcomes.values()] : null,
        first,
      });
    }
  }

  return reviews
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.first - b.first)
    .map(({ text, kind, occurrences, outcomes }) => ({ text, kind, occurrences, outcomes }));
}

/** People whose name is left as is in at least one place in the redacted text. */
export function unreplacedPeople(reviews: ProperNounReview[]): string[] {
  return reviews
    .filter((r) => r.kind === "person" && r.outcomes?.some((o) => !o.replaced))
    .map((r) => r.text);
}
