/**
 * Issues and manages Front Desk API keys (frontdesk-api-plan.md, phase 5).
 *
 *   npm run frontdesk:key -- --create=front-desk --studies=<study id>,<study id>
 *   npm run frontdesk:key -- --list
 *   npm run frontdesk:key -- --grant=front-desk --studies=<study id>
 *   npm run frontdesk:key -- --remove-studies=front-desk --studies=<study id>
 *   npm run frontdesk:key -- --revoke=front-desk
 *
 * The key is printed ONCE, when it is created. Only its hash is stored, so a
 * lost key can't be recovered. To replace a key, create a new one (with a new
 * name), switch Front Desk to it, then revoke the old one.
 *
 * One key serves Front Desk's preview and production: the interviewer app's
 * preview and production share one database, so revoking a key or removing
 * a study affects both at once. Front Desk treats the `404` it then gets for
 * a removed study as final and drops what it cached.
 *
 * Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (in .env.local, loaded
 * automatically). Migration 0034 must be applied first.
 */
import {
  createKey,
  grantStudies,
  KeyCommandError,
  listKeys,
  parseStudyIds,
  removeStudies,
  revokeKey,
} from "../src/frontdesk-api/manage-keys";
import { getFdapiRepository } from "../src/repositories/get-fdapi-repository";
import { getStudyRepository } from "../src/repositories/get-study-repository";

const USAGE = [
  "Usage: npm run frontdesk:key -- --create=<name> --studies=<id>,<id>",
  "       npm run frontdesk:key -- --list",
  "       npm run frontdesk:key -- --grant=<name> --studies=<id>,<id>",
  "       npm run frontdesk:key -- --remove-studies=<name> --studies=<id>,<id>",
  "       npm run frontdesk:key -- --revoke=<name>",
].join("\n");

function parseArgs(): Record<string, string> {
  return Object.fromEntries(
    process.argv.slice(2).map((arg) => {
      const [key, ...rest] = arg.replace(/^--/, "").split("=");
      return [key, rest.join("=")];
    }),
  );
}

const describeStudy = (s: { id: string; title: string | null }) =>
  `    ${s.id}  ${s.title ?? "(study deleted)"}`;

async function main() {
  const args = parseArgs();
  const deps = { fdapi: getFdapiRepository(), studies: getStudyRepository() };

  if ("list" in args) {
    const keys = await listKeys(deps);
    if (keys.length === 0) console.log("No Front Desk keys yet.");
    for (const { key, studies } of keys) {
      const status = key.revokedAt ? `REVOKED ${key.revokedAt.toISOString()}` : "active";
      console.log(
        `${key.name}  (id: ${key.id})  created ${key.createdAt.toISOString()}  ${status}`,
      );
      if (studies.length === 0) console.log("    (no studies)");
      studies.forEach((s) => console.log(describeStudy(s)));
    }
    return;
  }

  if (args.create) {
    const { plaintext, key, studies } = await createKey(
      deps,
      args.create,
      parseStudyIds(args.studies),
    );
    console.log(`Front Desk key created: ${key.name} (id: ${key.id}), for:`);
    studies.forEach((s) => console.log(describeStudy(s)));
    console.log("");
    console.log("Copy it now. It is shown only once:");
    console.log(`  API key:  ${plaintext}`);
    return;
  }

  if (args.grant) {
    const { key, studies } = await grantStudies(deps, args.grant, parseStudyIds(args.studies));
    console.log(`${key.name} can now also read:`);
    studies.forEach((s) => console.log(describeStudy(s)));
    return;
  }

  if (args["remove-studies"]) {
    const ids = parseStudyIds(args.studies);
    const { key } = await removeStudies(deps, args["remove-studies"], ids);
    console.log(`${key.name} can no longer read: ${ids.join(", ")}`);
    console.log(
      "Front Desk gets 404 study_not_found for them from now on, and drops what it cached.",
    );
    return;
  }

  if (args.revoke) {
    const key = await revokeKey(deps, args.revoke);
    console.log(`Revoked ${key.name} at ${key.revokedAt?.toISOString()}.`);
    console.log("Every request with it gets 401 from now on, in preview and production.");
    return;
  }

  console.error(USAGE);
  process.exit(1);
}

main().catch((error) => {
  if (error instanceof KeyCommandError) {
    console.error(error.message);
    process.exit(1);
  }
  console.error("Script failed to run:\n", error);
  process.exit(1);
});
