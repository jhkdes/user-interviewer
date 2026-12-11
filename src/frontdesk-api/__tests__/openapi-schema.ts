import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { parse } from "yaml";

/** Checks values against src/frontdesk-api/openapi.yaml, so the published description can't drift from the code. */
const document = parse(
  readFileSync(join(process.cwd(), "src", "frontdesk-api", "openapi.yaml"), "utf8"),
);

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(document, "frontdesk");

export const frontDeskOpenApi = document as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
  components: { schemas: Record<string, unknown> };
};

/** Every mismatch between `value` and the named schema; empty when it matches. */
export function schemaProblems(name: string, value: unknown): string[] {
  const validate = ajv.getSchema(`frontdesk#/components/schemas/${name}`);
  if (!validate) throw new Error(`openapi.yaml has no schema named ${name}`);
  return validate(value)
    ? []
    : (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`);
}
