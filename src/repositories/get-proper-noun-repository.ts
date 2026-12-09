import { createServerSupabaseClient } from "@/lib/supabase/client";
import { SupabaseProperNounRepository } from "./supabase/supabase-proper-noun-repository";
import type { ProperNounRepository } from "./proper-noun-repository";

/** Resolves the live ProperNounRepository (server-only). */
export function getProperNounRepository(): ProperNounRepository {
  return new SupabaseProperNounRepository(createServerSupabaseClient());
}
