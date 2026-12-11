import type { FdapiApiKey } from "@/domain";
import type { FdapiRepository } from "@/repositories/fdapi-repository";
import type { StudyRepository } from "@/repositories/study-repository";
import { generateFrontDeskKey, hashApiKey } from "./api-key";
import { isUuid } from "./query";

/**
 * Issuing and managing Front Desk API keys, for scripts/frontdesk-key.ts.
 * Keys are created by the operator, never through an endpoint. A key is
 * printed once at creation; only its hash is stored, so a lost key can't be
 * recovered: create a new one and revoke the old.
 */

export interface KeyDeps {
  fdapi: FdapiRepository;
  studies: StudyRepository;
}

/** A mistake in the operator's input. The message says what to fix. */
export class KeyCommandError extends Error {}

const NAME = /^[a-z0-9][a-z0-9-]{1,62}$/;

/** Splits `--studies=a,b` into IDs; each must be a UUID. */
export function parseStudyIds(raw: string | undefined): string[] {
  const ids = [
    ...new Set(
      (raw ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  if (ids.length === 0)
    throw new KeyCommandError("Give at least one study ID with --studies=<id>,<id>.");
  const bad = ids.filter((id) => !isUuid(id));
  if (bad.length > 0) throw new KeyCommandError(`Not a study ID: ${bad.join(", ")}`);
  return ids;
}

async function keyNamed(fdapi: FdapiRepository, name: string): Promise<FdapiApiKey> {
  const key = (await fdapi.listApiKeys()).find((k) => k.name === name);
  if (!key) throw new KeyCommandError(`No Front Desk key named "${name}".`);
  return key;
}

async function requireStudies(studies: StudyRepository, ids: string[]) {
  const found = await Promise.all(ids.map((id) => studies.getById(id)));
  const missing = ids.filter((_, i) => !found[i]);
  if (missing.length > 0) throw new KeyCommandError(`No study with ID: ${missing.join(", ")}`);
  return found.map((s) => ({ id: s!.id, title: s!.title }));
}

/** Creates a key scoped to the given studies. Returns the key itself, which is never stored. */
export async function createKey({ fdapi, studies }: KeyDeps, name: string, studyIds: string[]) {
  if (!NAME.test(name)) {
    throw new KeyCommandError(
      "Name must be 2-63 characters: lower-case letters, digits and hyphens.",
    );
  }
  if ((await fdapi.listApiKeys()).some((k) => k.name === name)) {
    throw new KeyCommandError(`A Front Desk key named "${name}" already exists.`);
  }
  const scoped = await requireStudies(studies, studyIds);

  const plaintext = generateFrontDeskKey();
  const key = await fdapi.createApiKey(name, hashApiKey(plaintext));
  for (const study of scoped) await fdapi.grantStudy(key.id, study.id);
  return { plaintext, key, studies: scoped };
}

/** Lets an existing key read more studies. */
export async function grantStudies({ fdapi, studies }: KeyDeps, name: string, studyIds: string[]) {
  const key = await keyNamed(fdapi, name);
  const scoped = await requireStudies(studies, studyIds);
  for (const study of scoped) await fdapi.grantStudy(key.id, study.id);
  return { key, studies: scoped };
}

/**
 * Stops a key reading studies. From the next request Front Desk gets
 * `404 study_not_found` for them, which it treats as final.
 */
export async function removeStudies({ fdapi }: KeyDeps, name: string, studyIds: string[]) {
  const key = await keyNamed(fdapi, name);
  for (const id of studyIds) await fdapi.removeStudy(key.id, id);
  return { key };
}

/** Revokes a key: every request with it gets `401` from now on, in preview and production alike. */
export async function revokeKey({ fdapi }: KeyDeps, name: string) {
  const key = await keyNamed(fdapi, name);
  return (await fdapi.revokeApiKey(key.id))!;
}

/** Every key, with its status and the studies it can read. */
export async function listKeys({ fdapi, studies }: KeyDeps) {
  const keys = await fdapi.listApiKeys();
  return Promise.all(
    keys
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map(async (key) => {
        const ids = await fdapi.listScope(key.id);
        const found = await Promise.all(ids.map((id) => studies.getById(id)));
        return {
          key,
          studies: ids.map((id, i) => ({ id, title: found[i]?.title ?? null })),
        };
      }),
  );
}
