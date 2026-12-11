import { beforeEach, describe, expect, it } from "vitest";
import { authenticateFrontDesk } from "../authenticate";
import {
  createKey,
  grantStudies,
  KeyCommandError,
  listKeys,
  parseStudyIds,
  removeStudies,
  revokeKey,
} from "../manage-keys";
import { buildWorld, type World } from "./world";

let w: World;
let deps: World & { fdapi: World["fdapi"]; studies: World["studies"] };

const bearer = (key: string) =>
  new Request("http://x", { headers: { Authorization: `Bearer ${key}` } });

beforeEach(async () => {
  w = await buildWorld();
  deps = w;
});

describe("parseStudyIds", () => {
  it("splits, trims and dedupes UUIDs, and rejects anything else", () => {
    const id = "5f2de8a6-fa44-4b2f-b4d5-50ae1c300a46";
    expect(parseStudyIds(` ${id},${id} `)).toEqual([id]);
    expect(() => parseStudyIds(undefined)).toThrow(KeyCommandError);
    expect(() => parseStudyIds(",")).toThrow("at least one study");
    expect(() => parseStudyIds(`${id},nope`)).toThrow("Not a study ID: nope");
  });
});

describe("Front Desk key management", () => {
  it("creates a working fdk_ key scoped to the given studies, storing only its hash", async () => {
    const { plaintext, key, studies } = await createKey(deps, "front-desk-2", [
      w.study.id,
      w.otherStudy.id,
    ]);

    expect(plaintext).toMatch(/^fdk_[A-Za-z0-9_-]{43}$/);
    expect(key.keyHash).not.toContain(plaintext);
    expect(studies.map((s) => s.title)).toEqual(["How PMs use AI", "Other"]);
    expect((await authenticateFrontDesk(bearer(plaintext), w.fdapi))?.id).toBe(key.id);
    expect(await w.fdapi.listScope(key.id)).toEqual([w.study.id, w.otherStudy.id].sort());
  });

  it("refuses a bad or taken name, or an unknown study, before creating anything", async () => {
    const before = (await w.fdapi.listApiKeys()).length;
    await expect(createKey(deps, "Front Desk", [w.study.id])).rejects.toThrow("lower-case");
    await expect(createKey(deps, "front-desk", [w.study.id])).rejects.toThrow("already exists");
    await expect(
      createKey(deps, "fd-new", [w.study.id, "5f2de8a6-0000-4b2f-b4d5-50ae1c300a46"]),
    ).rejects.toThrow("No study with ID: 5f2de8a6-0000-4b2f-b4d5-50ae1c300a46");
    expect((await w.fdapi.listApiKeys()).length).toBe(before);
  });

  it("grants and removes studies on an existing key", async () => {
    await grantStudies(deps, "front-desk", [w.otherStudy.id]);
    expect(await w.fdapi.isStudyInScope(w.keyId, w.otherStudy.id)).toBe(true);

    await removeStudies(deps, "front-desk", [w.study.id]);
    expect(await w.fdapi.listScope(w.keyId)).toEqual([w.otherStudy.id]);

    await expect(grantStudies(deps, "nobody", [w.study.id])).rejects.toThrow(
      'No Front Desk key named "nobody"',
    );
  });

  it("revokes a key so it stops authenticating", async () => {
    expect(await authenticateFrontDesk(bearer(w.key), w.fdapi)).not.toBeNull();
    const revoked = await revokeKey(deps, "front-desk");
    expect(revoked.revokedAt).toBeInstanceOf(Date);
    expect(await authenticateFrontDesk(bearer(w.key), w.fdapi)).toBeNull();
  });

  it("lists every key with its studies, marking deleted ones", async () => {
    await grantStudies(deps, "front-desk", [w.otherStudy.id]);
    await w.studies.delete(w.otherStudy.id);

    const [entry] = await listKeys(deps);
    expect(entry.key.name).toBe("front-desk");
    expect(entry.studies).toEqual(
      expect.arrayContaining([
        { id: w.study.id, title: "How PMs use AI" },
        { id: w.otherStudy.id, title: null },
      ]),
    );
  });
});
