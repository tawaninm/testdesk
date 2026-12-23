import type { ErrorRequestHandler, Request, RequestHandler } from "express";
import type { LogFn } from "../app.ts";
import {
  AppError,
  InvalidJsonError,
  NotFoundError,
  PayloadTooLargeError,
  formatErrorBody,
  isDatabaseUnavailableError,
} from "../errors.ts";

interface BodyParserError {
  type?: unknown;
  status?: unknown;
  statusCode?: unknown;
}

function isBodyParserError(err: unknown, expectedType: string, expectedStatus: number): boolean {
  if (!err || typeof err !== "object") return false;
  const candidate = err as BodyParserError;
  if (candidate.type === expectedType) return true;
  if (err instanceof SyntaxError && expectedStatus === 400 && (candidate.status === 400 || candidate.statusCode === 400)) {
    return true;
  }
  return false;
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new NotFoundError());
};

/** A 4xx that Express or the body parser raises itself: a broken escape in the path, an unknown charset or encoding. */
function frameworkClientError(err: unknown): number | null {
  const status = err instanceof Error ? (err as BodyParserError).status : null;
  return typeof status === "number" && status >= 400 && status < 500 ? status : null;
}

/** Only what helps to find the cause: no query string, body, cookie or SQL parameters. */
function logFailure(log: LogFn, req: Request, status: number, err: unknown): void {
  const { name, code, message, stack, cause } = (err ?? {}) as Error & { code?: string };
  const reason = cause instanceof Error ? cause.message : undefined;
  log(JSON.stringify({ event: "request_failed", method: req.method, path: req.originalUrl.split("?")[0], status, name, code, message, reason, stack, at: new Date().toISOString() }));
}

export const createErrorHandler = (log: LogFn): ErrorRequestHandler => (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (isBodyParserError(err, "entity.too.large", 413)) {
    const tooLarge = new PayloadTooLargeError();
    res.status(tooLarge.status).json(formatErrorBody(tooLarge.code, tooLarge.message));
    return;
  }

  if (isBodyParserError(err, "entity.parse.failed", 400)) {
    const invalidJson = new InvalidJsonError();
    res.status(invalidJson.status).json(formatErrorBody(invalidJson.code, invalidJson.message));
    return;
  }

  if (err instanceof AppError) {
    if (err.status >= 500 && err.code !== "mail_not_sent") logFailure(log, req, err.status, err);
    if (err.headers) {
      for (const [key, value] of Object.entries(err.headers)) {
        res.setHeader(key, value);
      }
    }
    const body = formatErrorBody(err.code, err.message, err.fields);
    res.status(err.status).json(err.extra ? { ...err.extra, ...body } : body);
    return;
  }

  const clientError = frameworkClientError(err);
  if (clientError !== null) {
    res.status(clientError).json(formatErrorBody("bad_request", "The request could not be read"));
    return;
  }

  if (isDatabaseUnavailableError(err)) {
    logFailure(log, req, 503, err);
    res.status(503).json(formatErrorBody("service_unavailable", "Service temporarily unavailable"));
    return;
  }

  logFailure(log, req, 500, err);
  res.status(500).json(formatErrorBody("internal_error", "Internal server error"));
};
