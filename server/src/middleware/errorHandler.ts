import type { ErrorRequestHandler, RequestHandler } from "express";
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

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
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
    if (err.headers) {
      for (const [key, value] of Object.entries(err.headers)) {
        res.setHeader(key, value);
      }
    }
    const body = formatErrorBody(err.code, err.message, err.fields);
    res.status(err.status).json(err.extra ? { ...err.extra, ...body } : body);
    return;
  }

  if (isDatabaseUnavailableError(err)) {
    res.status(503).json(formatErrorBody("service_unavailable", "Service temporarily unavailable"));
    return;
  }

  res.status(500).json(formatErrorBody("internal_error", "Internal server error"));
};
