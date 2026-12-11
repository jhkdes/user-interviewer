import type { ProperNoun } from "@/proper-nouns/types";

/**
 * The proper nouns detected in an interview's original transcript
 * (`interviews.proper_nouns`, migration 0035). Kept apart from `Interview`
 * so the list never travels with an interview object into other routes.
 */
export interface ProperNounRepository {
  /** Null when not detected yet, or for an unknown interview. */
  get(interviewId: string): Promise<ProperNoun[] | null>;
  save(interviewId: string, nouns: ProperNoun[]): Promise<void>;
}
