import { readFileSync } from "node:fs";
import type { RequestHandler } from "express";
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { parse } from "yaml";
import { ValidationError, type ErrorFields } from "../errors.ts";

export type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

interface OpenApiDocument {
  paths?: Record<string, Record<string, {
    requestBody?: {
      content?: Record<string, { schema?: unknown }>;
    };
  }>>;
  components?: {
    schemas?: Record<string, unknown>;
  };
}

const SPEC_ID = "openapi://testdesk";
const SCHEMA_REF_PREFIX = "#/components/schemas/";

function rewriteRefs(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(rewriteRefs);
  }
  if (node !== null && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === "$ref" && typeof value === "string" && value.startsWith(SCHEMA_REF_PREFIX)) {
        out[key] = `${SPEC_ID}#/$defs/${value.slice(SCHEMA_REF_PREFIX.length)}`;
      } else {
        out[key] = rewriteRefs(value);
      }
    }
    return out;
  }
  return node;
}

function buildValidators(): Map<string, ValidateFunction> {
  const specUrl = new URL("../../../contract/openapi.yaml", import.meta.url);
  const spec = parse(readFileSync(specUrl, "utf8")) as OpenApiDocument;

  const ajv = new Ajv2020({ allErrors: true });
  const applyFormats = addFormats.default;
  applyFormats(ajv);

  if (spec.components?.schemas) {
    ajv.addSchema({
      $id: SPEC_ID,
      $defs: rewriteRefs(spec.components.schemas),
    });
  }

  const validators = new Map<string, ValidateFunction>();
  for (const [openApiPath, pathItem] of Object.entries(spec.paths ?? {})) {
    for (const [method, operation] of Object.entries(pathItem)) {
      const schema = operation?.requestBody?.content?.["application/json"]?.schema;
      if (!schema) continue;
      const compiled = ajv.compile(rewriteRefs(schema) as object);
      validators.set(`${method.toLowerCase()} ${openApiPath}`, compiled);
    }
  }

  return validators;
}

const validators = buildValidators();

function pointerToField(instancePath: string): string {
  if (!instancePath) return "";
  return instancePath
    .slice(1)
    .split("/")
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"))
    .join(".");
}

function extractFields(errors: ErrorObject[] | null | undefined): ErrorFields {
  const fields: ErrorFields = {};
  if (!errors || errors.length === 0) {
    fields.body = "is invalid";
    return fields;
  }

  for (const err of errors) {
    const base = pointerToField(err.instancePath);
    const params = err.params as Record<string, unknown>;

    if (err.keyword === "required" && typeof params.missingProperty === "string") {
      const field = base ? `${base}.${params.missingProperty}` : params.missingProperty;
      fields[field] ??= "is required";
      continue;
    }

    if (err.keyword === "additionalProperties" && typeof params.additionalProperty === "string") {
      const field = base ? `${base}.${params.additionalProperty}` : params.additionalProperty;
      fields[field] ??= "is not allowed";
      continue;
    }

    const field = base || "body";
    fields[field] ??= err.message ?? "is invalid";
  }

  return fields;
}

/**
 * Validates `req.body` against the JSON requestBody schema defined for `(method, openApiPath)`
 * in `contract/openapi.yaml`. Fails fast at startup if the operation has no schema.
 */
export function validateBody(method: HttpMethod, openApiPath: string): RequestHandler {
  const key = `${method} ${openApiPath}`;
  const validate = validators.get(key);
  if (!validate) {
    throw new Error(`No requestBody schema found in contract/openapi.yaml for ${key}`);
  }

  return (req, _res, next) => {
    if (validate(req.body)) {
      next();
      return;
    }
    next(new ValidationError(extractFields(validate.errors)));
  };
}
