import type { ProperNoun } from "@/proper-nouns/types";
import type { ProperNounRepository } from "../proper-noun-repository";

export class InMemoryProperNounRepository implements ProperNounRepository {
  private readonly byInterview = new Map<string, ProperNoun[]>();

  async get(interviewId: string): Promise<ProperNoun[] | null> {
    const nouns = this.byInterview.get(interviewId);
    return nouns ? nouns.map((n) => ({ ...n })) : null;
  }

  async save(interviewId: string, nouns: ProperNoun[]): Promise<void> {
    this.byInterview.set(
      interviewId,
      nouns.map((n) => ({ ...n })),
    );
  }
}
