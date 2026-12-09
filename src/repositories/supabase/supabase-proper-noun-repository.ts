import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProperNoun } from "@/proper-nouns/types";
import type { ProperNounRepository } from "../proper-noun-repository";

export class SupabaseProperNounRepository implements ProperNounRepository {
  constructor(private readonly client: SupabaseClient) {}

  async get(interviewId: string): Promise<ProperNoun[] | null> {
    const { data, error } = await this.client
      .from("interviews")
      .select("proper_nouns")
      .eq("id", interviewId)
      .maybeSingle();
    if (error) throw new Error(`Failed to fetch proper nouns: ${error.message}`);
    return (data?.proper_nouns as ProperNoun[] | null | undefined) ?? null;
  }

  async save(interviewId: string, nouns: ProperNoun[]): Promise<void> {
    const { error } = await this.client
      .from("interviews")
      .update({ proper_nouns: nouns })
      .eq("id", interviewId);
    if (error) throw new Error(`Failed to save proper nouns: ${error.message}`);
  }
}
