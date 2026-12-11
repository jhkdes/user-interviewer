import { createServerSupabaseClient } from "@/lib/supabase/client";
import { SupabaseFdapiRepository } from "./supabase/supabase-fdapi-repository";
import type { FdapiRepository } from "./fdapi-repository";

/** Resolves the live FdapiRepository (server-only). */
export function getFdapiRepository(): FdapiRepository {
  return new SupabaseFdapiRepository(createServerSupabaseClient());
}
