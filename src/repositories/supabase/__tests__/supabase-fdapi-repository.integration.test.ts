import type { SupabaseClient } from "@supabase/supabase-js";
import { describe } from "vitest";
import { createServerSupabaseClient } from "@/lib/supabase/client";
import { runFdapiRepositoryContractTests } from "../../contract-tests/fdapi-repository.contract";
import { SupabaseFdapiRepository } from "../supabase-fdapi-repository";
import { SupabaseInterviewRepository } from "../supabase-interview-repository";
import { SupabaseStudyRepository } from "../supabase-study-repository";
import { hasSupabaseTestEnv } from "./test-env";

/**
 * Needs migration 0034 on the test project. Each test gets two fresh studies,
 * so the change feed and participant numbering start from zero.
 */
describe.skipIf(!hasSupabaseTestEnv)("SupabaseFdapiRepository (integration)", () => {
  let client: SupabaseClient;

  runFdapiRepositoryContractTests(async () => {
    client ??= createServerSupabaseClient();
    const studies = new SupabaseStudyRepository(client);
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const make = (name: string) =>
      studies.create({
        title: `fdapi contract ${name}`,
        description: "Front Desk API repository contract test",
        preInterviewQuestions: [],
        linkToken: `fdapi-contract-${name}-${suffix}`,
      });
    const [study, other] = await Promise.all([make("a"), make("b")]);
    return {
      repo: new SupabaseFdapiRepository(client),
      interviews: new SupabaseInterviewRepository(client),
      studyId: study.id,
      otherStudyId: other.id,
    };
  });
});
