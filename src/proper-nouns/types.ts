export const PROPER_NOUN_KINDS = ["person", "company", "product", "other"] as const;
export type ProperNounKind = (typeof PROPER_NOUN_KINDS)[number];

/** A proper noun found in an interview's original transcript, spelled as it appears there. */
export interface ProperNoun {
  text: string;
  kind: ProperNounKind;
}

/** What one or more occurrences of a proper noun became in the redacted text. */
export interface ProperNounOutcome {
  /** The redacted text where the noun stood. Equal to the noun itself when it wasn't replaced; "" when it was deleted. */
  shownAs: string;
  replaced: boolean;
  count: number;
}

export interface ProperNounReview {
  text: string;
  kind: ProperNounKind;
  /** How many times the noun appears in the original transcript. */
  occurrences: number;
  /** Null when the redacted turns can't be paired with the original turns. */
  outcomes: ProperNounOutcome[] | null;
}
