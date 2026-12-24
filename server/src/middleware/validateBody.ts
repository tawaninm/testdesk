import { readFileSync } from "node:fs";
import type { RequestHandler } from "express";
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { parse } from "yaml";
import { ValidationError, type ErrorFields } from "../errors.ts";

export type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

declare module "express-serve-static-core" {
  interface Request {
    validatedQuery?: Record<string, unknown>;
  }
}

interface OpenApiParameter {
  $ref?: string;
  name?: string;
  in?: string;
  required?: boolean;
  schema?: Record<string, unknown>;
}

interface OpenApiOperation {
  parameters?: OpenApiParameter[];
  requestBody?: {
    content?: Record<string, { schema?: unknown }>;
  };
}

interface OpenApiPathItem {
  parameters?: OpenApiParameter[];
  get?: OpenApiOperation;
  post?: OpenApiOperation;
  put?: OpenApiOperation;
  patch?: OpenApiOperation;
  delete?: OpenApiOperation;
}

interface OpenApiDocument {
  paths?: Record<string, OpenApiPathItem>;
  components?: {
    schemas?: Record<string, unknown>;
    parameters?: Record<string, OpenApiParameter>;
  };
}

interface ResolvedQueryParam {
  name: string;
  required: boolean;
  schema: Record<string, unknown>;
  primitiveType: "integer" | "number" | "boolean" | "string" | "other";
}

interface CompiledQueryValidator {
  validate: ValidateFunction;
  params: ResolvedQueryParam[];
}

const SPEC_ID = "openapi://testdesk";
const SCHEMA_REF_PREFIX = "#/components/schemas/";
const PARAM_REF_PREFIX = "#/components/parameters/";
const INTEGER_RE = /^-?\d+$/;
const HTTP_METHODS: readonly HttpMethod[] = ["get", "post", "put", "patch", "delete"];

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

function resolveParameter(
  param: OpenApiParameter,
  componentParams: Record<string, OpenApiParameter> | undefined,
): OpenApiParameter | null {
  if (typeof param.$ref === "string" && param.$ref.startsWith(PARAM_REF_PREFIX)) {
    const name = param.$ref.slice(PARAM_REF_PREFIX.length);
    return componentParams?.[name] ?? null;
  }
  return param;
}

function resolvePrimitiveType(
  schema: Record<string, unknown>,
  componentSchemas: Record<string, unknown> | undefined,
): ResolvedQueryParam["primitiveType"] {
  let target: Record<string, unknown> | undefined = schema;
  if (typeof target.$ref === "string" && target.$ref.startsWith(SCHEMA_REF_PREFIX)) {
    const refName = target.$ref.slice(SCHEMA_REF_PREFIX.length);
    const refSchema = componentSchemas?.[refName];
    target = refSchema && typeof refSchema === "object" ? (refSchema as Record<string, unknown>) : undefined;
  }
  const type = target?.type;
  if (type === "integer" || type === "number" || type === "boolean" || type === "string") {
    return type;
  }
  return "other";
}

function buildValidators(): {
  bodyValidators: Map<string, ValidateFunction>;
  queryValidators: Map<string, CompiledQueryValidator>;
} {
  const specUrl = new URL("../../../contract/openapi.yaml", import.meta.url);
  const spec = parse(readFileSync(specUrl, "utf8")) as OpenApiDocument;

  const applyFormats = addFormats.default;

  const bodyAjv = new Ajv2020({ allErrors: true });
  applyFormats(bodyAjv);

  const queryAjv = new Ajv2020({ allErrors: true, useDefaults: true });
  applyFormats(queryAjv);

  if (spec.components?.schemas) {
    const defsSchema = {
      $id: SPEC_ID,
      $defs: rewriteRefs(spec.components.schemas),
    };
    bodyAjv.addSchema(defsSchema);
    queryAjv.addSchema(defsSchema);
  }

  const bodyValidators = new Map<string, ValidateFunction>();
  const queryValidators = new Map<string, CompiledQueryValidator>();

  for (const [openApiPath, pathItem] of Object.entries(spec.paths ?? {})) {
    const pathParams = pathItem.parameters ?? [];

    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;

      const key = `${method} ${openApiPath}`;

      const bodySchema = operation.requestBody?.content?.["application/json"]?.schema;
      if (bodySchema) {
        bodyValidators.set(key, bodyAjv.compile(rewriteRefs(bodySchema) as object));
      }

      // Operation parameters override path-level parameters with the same (in, name).
      const mergedQueryParams = new Map<string, ResolvedQueryParam>();
      for (const rawParam of [...pathParams, ...(operation.parameters ?? [])]) {
        const resolved = resolveParameter(rawParam, spec.components?.parameters);
        if (!resolved || resolved.in !== "query" || !resolved.name || !resolved.schema) continue;
        mergedQueryParams.set(resolved.name, {
          name: resolved.name,
          required: Boolean(resolved.required),
          schema: resolved.schema,
          primitiveType: resolvePrimitiveType(resolved.schema, spec.components?.schemas),
        });
      }

      if (mergedQueryParams.size > 0) {
        const params = [...mergedQueryParams.values()];
        const properties: Record<string, unknown> = {};
        const required: string[] = [];
        for (const param of params) {
          properties[param.name] = rewriteRefs(param.schema);
          if (param.required) {
            required.push(param.name);
          }
        }
        const querySchema: Record<string, unknown> = {
          type: "object",
          properties,
          additionalProperties: true,
        };
        if (required.length > 0) {
          querySchema.required = required;
        }
        queryValidators.set(key, {
          validate: queryAjv.compile(querySchema),
          params,
        });
      }
    }
  }

  return { bodyValidators, queryValidators };
}

const { bodyValidators, queryValidators } = buildValidators();

function pointerToField(instancePath: string): string {
  if (!instancePath) return "";
  return instancePath
    .slice(1)
    .split("/")
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"))
    .join(".");
}

function extractFields(errors: ErrorObject[] | null | undefined): ErrorFields {
  const fields = Object.create(null) as ErrorFields; // no inherited names: a field may be called "toString"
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

const UNSTORABLE_MESSAGE = "must not contain NUL characters or broken Unicode";

/** Postgres text refuses NUL, and its JSON refuses half of a surrogate pair. */
function isUnstorable(text: string): boolean {
  return text.includes("\u0000") || /\p{Surrogate}/u.test(text);
}

function hasUnstorable(root: unknown): boolean {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current === "string") {
      if (isUnstorable(current)) return true;
      continue;
    }
    if (Array.isArray(current)) {
      for (const item of current) stack.push(item);
      continue;
    }
    if (current !== null && typeof current === "object") {
      for (const [k, v] of Object.entries(current)) {
        if (isUnstorable(k)) return true;
        stack.push(v);
      }
    }
  }
  return false;
}

function collectUnstorableFields(root: unknown, fields: ErrorFields): void {
  const stack: Array<{ value: unknown; path: string }> = [{ value: root, path: "" }];
  while (stack.length > 0) {
    const frame = stack.pop()!;
    const { value, path } = frame;

    if (typeof value === "string") {
      if (isUnstorable(value)) {
        fields[path || "body"] ??= UNSTORABLE_MESSAGE;
      }
      continue;
    }

    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) {
        const nextPath = path ? `${path}.${i}` : String(i);
        stack.push({ value: value[i], path: nextPath });
      }
      continue;
    }

    if (value !== null && typeof value === "object") {
      const entries = Object.entries(value);
      for (let i = entries.length - 1; i >= 0; i--) {
        const [key, nested] = entries[i]!;
        const nextPath = path ? `${path}.${key}` : key;
        if (isUnstorable(key)) {
          fields[nextPath] ??= UNSTORABLE_MESSAGE;
        }
        stack.push({ value: nested, path: nextPath });
      }
    }
  }
}

/**
 * Global guard for all API routes against text that Postgres cannot store. Any such string in
 * `req.body` (at any depth) or `req.query` is rejected with 400 `validation_failed` naming every offending field.
 * Not the two OAuth addresses: the browser opens them itself, so they answer with a redirect, and they store no text
 * from the query except `next`, which sanitizeNext checks.
 */
export const rejectUnstorableText: RequestHandler = (req, _res, next) => {
  if (req.path.toLowerCase().startsWith("/api/auth/oauth/")) {
    next();
    return;
  }

  const fields = Object.create(null) as ErrorFields; // no inherited names: a field may be called "toString"

  if (req.body !== undefined) {
    collectUnstorableFields(req.body, fields);
  }

  if (req.query && typeof req.query === "object") {
    for (const [key, value] of Object.entries(req.query)) {
      if (isUnstorable(key) || hasUnstorable(value)) {
        fields[key] ??= UNSTORABLE_MESSAGE;
      }
    }
  }

  if (Object.keys(fields).length > 0) {
    next(new ValidationError(fields));
    return;
  }

  next();
};

/**
 * Validates `req.body` against the JSON requestBody schema defined for `(method, openApiPath)`
 * in `contract/openapi.yaml`. Fails fast at startup if the operation has no schema.
 */
export function validateBody(method: HttpMethod, openApiPath: string): RequestHandler {
  const key = `${method} ${openApiPath}`;
  const validate = bodyValidators.get(key);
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

function coerceQueryValue(raw: unknown, primitiveType: ResolvedQueryParam["primitiveType"]): unknown {
  if (typeof raw !== "string") {
    return raw;
  }
  if (primitiveType === "integer") {
    if (!INTEGER_RE.test(raw)) return raw;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) ? parsed : raw;
  }
  if (primitiveType === "number") {
    if (raw.trim() === "") return raw;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : raw;
  }
  if (primitiveType === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
    return raw;
  }
  return raw;
}

/**
 * Validates `req.query` against the query parameter schemas defined for `(method, openApiPath)`
 * in `contract/openapi.yaml`, applying defaults and coercing typed scalars.
 * Stores the validated query object on `req.validatedQuery` (Express 5 `req.query` is read-only).
 * Fails fast at startup if the operation defines no query parameters.
 */
export function validateQuery(method: HttpMethod, openApiPath: string): RequestHandler {
  const key = `${method} ${openApiPath}`;
  const compiled = queryValidators.get(key);
  if (!compiled) {
    throw new Error(`No query parameters found in contract/openapi.yaml for ${key}`);
  }

  return (req, _res, next) => {
    const candidate: Record<string, unknown> = {};
    const query = req.query as Record<string, unknown>;

    for (const param of compiled.params) {
      const raw = query[param.name];
      if (raw !== undefined) {
        candidate[param.name] = coerceQueryValue(raw, param.primitiveType);
      }
    }

    if (compiled.validate(candidate)) {
      req.validatedQuery = candidate;
      next();
      return;
    }

    next(new ValidationError(extractFields(compiled.validate.errors)));
  };
}
