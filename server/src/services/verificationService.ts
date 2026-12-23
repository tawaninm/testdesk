import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import type { operations } from "../../../shared/api.ts";
import type { LogFn } from "../app.ts";
import { AppError, RateLimitedError, UnauthenticatedError } from "../errors.ts";
import type { Mail, Mailer } from "../ports.ts";
import {
  prepareVerificationResend,
  verifyEmailByToken,
} from "../repositories/verificationRepository.ts";
import { limitMailsPerIp, maskEmail, type User } from "./authService.ts";

export type VerifyEmailInput = operations["verifyEmail"]["requestBody"]["content"]["application/json"];

export interface VerificationContext {
  pool: Pool;
  log: LogFn;
  origin: string;
  mailer?: Mailer;
  signupsPerIp: number;
}

const EMAIL_TOKEN_BYTES = 32;
const RESENDS_PER_HOUR = 3;
const RESEND_WINDOW_SECONDS = 3_600;
const VERIFICATION_SUBJECT = "Verify your email for testdesk";
const INVALID_TOKEN_MESSAGE = "Verification link is invalid or has expired";
const MAIL_NOT_SENT_MESSAGE = "Could not send verification email";

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function createVerificationToken(): { token: string; tokenHash: Buffer } {
  const token = randomBytes(EMAIL_TOKEN_BYTES).toString("base64url");
  return { token, tokenHash: sha256(token) };
}

function buildVerificationMail(origin: string, to: string, token: string): Mail {
  const link = `${origin}/verify-email#token=${token}`;
  return {
    to,
    subject: VERIFICATION_SUBJECT,
    text: [
      "Confirm your email address for testdesk by opening this link while logged in to testdesk:",
      "",
      link,
      "",
      "This link works once and expires in 30 minutes.",
      "If you did not sign up for testdesk, you can ignore this email.",
    ].join("\n"),
    html: [
      "<p>Confirm your email address for testdesk by opening this link while logged in to testdesk:</p>",
      `<p><a href="${link}">${link}</a></p>`,
      "<p>This link works once and expires in 30 minutes.</p>",
      "<p>If you did not sign up for testdesk, you can ignore this email.</p>",
    ].join("\n"),
  };
}

function emitMailFailedLog(log: LogFn, email: string, err: unknown): void {
  const message = err instanceof Error && err.message.length > 0 ? err.message : MAIL_NOT_SENT_MESSAGE;
  log(
    JSON.stringify({
      event: "mail_failed",
      email: maskEmail(email),
      at: new Date().toISOString(),
      message,
    }),
  );
}

/** Sends the initial verification mail after sign-up commits; failures are logged and never fail the 201. */
export async function sendSignupVerificationMail(
  ctx: Pick<VerificationContext, "log" | "origin" | "mailer">,
  email: string,
  token: string,
): Promise<void> {
  if (!ctx.mailer) return;
  try {
    await ctx.mailer.send(buildVerificationMail(ctx.origin, email, token));
  } catch (err) {
    emitMailFailedLog(ctx.log, email, err);
  }
}

export async function verifyEmail(pool: Pool, userId: string, sessionHash: Buffer, token: string): Promise<User> {
  const outcome = await verifyEmailByToken(pool, userId, sessionHash, sha256(token));
  if (outcome.status === "missing") {
    throw new UnauthenticatedError();
  }
  if (outcome.status === "invalid_token") {
    throw new AppError(400, "invalid_token", INVALID_TOKEN_MESSAGE);
  }
  return outcome.user;
}

export async function resendVerification(ctx: VerificationContext, { id: userId, emailVerified }: User, ip: string): Promise<void> {
  if (emailVerified) return;
  await limitMailsPerIp(ctx.pool, ip, ctx.signupsPerIp);

  const { token, tokenHash } = createVerificationToken();
  const outcome = await prepareVerificationResend(
    ctx.pool,
    userId,
    tokenHash,
    ctx.mailer !== undefined,
    RESENDS_PER_HOUR,
  );

  if (outcome.status === "missing") {
    throw new UnauthenticatedError();
  }
  if (outcome.status === "already_verified") {
    return;
  }
  if (outcome.status === "no_mailer") {
    emitMailFailedLog(ctx.log, outcome.email, new Error("The mail service is not set up"));
    throw new AppError(502, "mail_not_sent", MAIL_NOT_SENT_MESSAGE);
  }
  if (outcome.status === "rate_limited") {
    const retryAfter = Math.min(RESEND_WINDOW_SECONDS, Math.max(1, Math.ceil(outcome.retrySecs)));
    throw new RateLimitedError(retryAfter);
  }

  try {
    await ctx.mailer!.send(buildVerificationMail(ctx.origin, outcome.email, token));
  } catch (err) {
    emitMailFailedLog(ctx.log, outcome.email, err);
    throw new AppError(502, "mail_not_sent", MAIL_NOT_SENT_MESSAGE);
  }
}
