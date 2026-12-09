import type { TranscriptEntry } from "@/domain";
import type { LLMProviderAdapter } from "@/llm";
import { findOccurrences } from "./review";
import { PROPER_NOUN_KINDS, type ProperNoun, type ProperNounKind } from "./types";

/**
 * Asks the LLM for the proper nouns in `transcript`, then cleans the answer:
 * trims, drops blanks, bracketed placeholders and unknown kinds, keeps one
 * entry per spelling (ignoring case), and keeps only nouns that really appear
 * in the transcript as a whole word, so nothing invented survives. The
 * participant's own first name is always included when it appears, whatever
 * the LLM said.
 */
export async function detectProperNouns(
  llm: LLMProviderAdapter,
  transcript: TranscriptEntry[],
  firstName: string,
): Promise<ProperNoun[]> {
  const { properNouns } = await llm.detectProperNouns({
    transcript: transcript.map(({ speaker, text }) => ({ speaker, text })),
  });

  const candidates: ProperNoun[] = [
    ...(firstName.trim() ? [{ text: firstName.trim(), kind: "person" as const }] : []),
    ...properNouns.map((n) => ({ text: String(n.text ?? "").trim(), kind: n.kind })),
  ];

  const seen = new Set<string>();
  const nouns: ProperNoun[] = [];
  for (const { text, kind } of candidates) {
    const key = text.toLowerCase();
    if (!text || /^\[.*\]$/.test(text) || seen.has(key)) continue;
    if (!PROPER_NOUN_KINDS.includes(kind as ProperNounKind)) continue;
    if (!transcript.some((turn) => findOccurrences(turn.text ?? "", text).length > 0)) continue;
    seen.add(key);
    nouns.push({ text, kind });
  }
  return nouns;
}
