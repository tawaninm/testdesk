import type { components } from "../../shared/api.ts";

export type ApiErrorBody = components["schemas"]["Error"];
export type ErrorFields = Record<string, string>;

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: ErrorFields;
  readonly headers?: Record<string, string>;
  readonly extra?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    options?: {
      fields?: ErrorFields;
      headers?: Record<string, string>;
      extra?: Record<string, unknown>;
      cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
    this.fields = options?.fields;
    this.headers = options?.headers;
    this.extra = options?.extra;
  }
}

export class ValidationError extends AppError {
  constructor(fields: ErrorFields, message = "Validation failed") {
    super(400, "validation_failed", message, { fields });
  }
}

export class InvalidJsonError extends AppError {
  constructor(message = "Malformed JSON request body") {
    super(400, "invalid_json", message);
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = "Request body exceeds 100 KB limit") {
    super(413, "payload_too_large", message);
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = "Authentication required", code = "unauthenticated") {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(code = "forbidden", message = "Forbidden") {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Not found") {
    super(404, "not_found", message);
  }
}

export class ConflictError extends AppError {
  constructor(code = "conflict", message = "Conflict", extra?: Record<string, unknown>) {
    super(409, code, message, extra ? { extra } : undefined);
  }
}

export class RateLimitedError extends AppError {
  constructor(retryAfterSeconds: number, message = "Too many attempts; try again later") {
    super(429, "rate_limited", message, {
      headers: { "Retry-After": String(retryAfterSeconds) },
    });
  }
}

export class NotImplementedError extends AppError {
  constructor(message = "not implemented") {
    super(501, "not_implemented", message);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "Service temporarily unavailable", cause?: unknown) {
    super(503, "service_unavailable", message, { cause });
  }
}

export function formatErrorBody(code: string, message: string, fields?: ErrorFields): ApiErrorBody {
  if (fields && Object.keys(fields).length > 0) {
    return { error: { code, message, fields } };
  }
  return { error: { code, message } };
}

const DB_UNAVAILABLE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "53300", // too_many_connections
  "57014", // query_canceled, also by a statement timeout
]);

const DB_UNAVAILABLE_MESSAGE = /timeout exceeded when trying to connect|query read timeout|connection terminated|cannot use a pool after calling end/i;

export function isDatabaseUnavailableError(err: unknown, seen = new Set<unknown>()): boolean {
  if (!err || typeof err !== "object" || seen.has(err)) return false;
  seen.add(err);

  const rec = err as { code?: unknown; message?: unknown; cause?: unknown; errors?: unknown };

  if (typeof rec.code === "string") {
    if (DB_UNAVAILABLE_CODES.has(rec.code)) return true;
    // PostgreSQL SQLSTATE classes: 08xxx (Connection Exception), 57Pxx (Operator Intervention / shutdown)
    if (rec.code.startsWith("08") || rec.code.startsWith("57P")) return true;
  }

  if (typeof rec.message === "string" && DB_UNAVAILABLE_MESSAGE.test(rec.message)) {
    return true;
  }

  if (Array.isArray(rec.errors)) {
    for (const inner of rec.errors) {
      if (isDatabaseUnavailableError(inner, seen)) return true;
    }
  }

  if (rec.cause !== undefined && isDatabaseUnavailableError(rec.cause, seen)) {
    return true;
  }

  return false;
}
