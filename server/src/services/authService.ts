import { createHash, randomBytes } from "node:crypto";
import argon2 from "argon2";
import type { Pool } from "pg";
import type { components } from "../../../shared/api.ts";
import { DEMO_USERS } from "../../../shared/demo.ts";
import type { LogFn } from "../app.ts";
import { ConflictError, RateLimitedError, UnauthenticatedError } from "../errors.ts";
import {
  createSessionForPassword,
  createUserWithSession,
  deleteExpiredAuthRows,
  deleteLoginAttempt,
  deleteSession,
  findLiveSessionUser,
  findUserByEmail,
  getLoginAttemptStats,
  insertLoginAttempt,
  takeMemberAttempt,
  takeSignupAttempt,
  type LoginAttemptStats,
} from "../repositories/authRepository.ts";
import { isUniqueViolation } from "../rows.ts";

export type SignupInput = components["schemas"]["SignupInput"];
export type LoginInput = components["schemas"]["LoginInput"];
export type User = components["schemas"]["User"];

export const SESSION_COOKIE_NAME = "sid";
const SESSION_TOKEN_BYTES = 32;
const SESSION_MAX_AGE_SECONDS = 604_800; // 7 days
const RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
const EMAIL_FAILURE_LIMIT = 5;
const IP_FAILURE_LIMIT = 20;
export const SIGNUPS_PER_IP = 20;
// Their password stands on the login page, so there is nothing to guess; a limit per email would only let
// anybody lock the demo for everybody. The limit per IP still holds.
const DEMO_EMAILS: ReadonlySet<string> = new Set(DEMO_USERS.map((u) => u.email));

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 4,
} as const;

// Precomputed valid argon2id hash with identical parameters to ARGON2_OPTIONS so unknown emails
// spend the same verification time as existing accounts (mitigates email-enumeration timing).
const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=65536,t=3,p=4$ca0U/hXGH4cE/haUsS1tNg$NQWTEr3ctcWlXm10LBdDsW1iKEH6Nf2u+UmFkLQijcs";

const INVALID_CREDENTIALS_MESSAGE = "Invalid email or password";
export function hashSessionToken(sid: string): Buffer {
  return createHash("sha256").update(sid).digest();
}

export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
}

export function formatSessionCookie(sid: string): string {
  return `${SESSION_COOKIE_NAME}=${sid}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}`;
}

export function formatClearSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

/**
 * Masks an email for structured logs: first character of local part + "***@" + lowercased domain.
 */
export function maskEmail(email: string): string {
  const atIndex = email.lastIndexOf("@");
  if (atIndex <= 0) return "***";
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1).toLowerCase();
  const firstChar = Array.from(local)[0] ?? "";
  return `${firstChar}***@${domain}`;
}

function emitFailedLoginLog(log: LogFn, email: string, ip: string): void {
  log(
    JSON.stringify({
      event: "login_failed",
      email: maskEmail(email),
      ip,
      at: new Date().toISOString(),
    }),
  );
}

function computeRetryAfterSeconds(email: string, stats: LoginAttemptStats): number | null {
  const emailBlocked = !DEMO_EMAILS.has(email.toLowerCase()) && stats.emailCount > EMAIL_FAILURE_LIMIT;
  const ipBlocked = stats.ipCount > IP_FAILURE_LIMIT;
  if (!emailBlocked && !ipBlocked) return null;

  const candidates: number[] = [];
  if (emailBlocked && stats.emailRetrySecs !== null) {
    candidates.push(stats.emailRetrySecs);
  }
  if (ipBlocked && stats.ipRetrySecs !== null) {
    candidates.push(stats.ipRetrySecs);
  }

  const rawSeconds = candidates.length > 0 ? Math.max(...candidates) : RATE_LIMIT_WINDOW_SECONDS;
  return withinWindow(rawSeconds);
}

function withinWindow(seconds: number): number {
  return Math.min(RATE_LIMIT_WINDOW_SECONDS, Math.max(1, Math.ceil(seconds)));
}

export interface AuthResult {
  user: User;
  sid: string;
}

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

/** One limit for sign-ups and "Send again", because each of them sends a mail to an address that nobody has verified. */
export async function limitMailsPerIp(pool: Pool, ip: string, limit: number): Promise<void> {
  const waitSeconds = await takeSignupAttempt(pool, ip, limit);
  if (waitSeconds !== null) throw new RateLimitedError(withinWindow(waitSeconds));
}

const MEMBER_TRIES_PER_USER = 30;

/** Adding a member tells whether an address has an account here, so nobody gets to ask that for a whole list. */
export async function limitMemberTries(pool: Pool, userId: string): Promise<void> {
  const waitSeconds = await takeMemberAttempt(pool, userId, MEMBER_TRIES_PER_USER);
  if (waitSeconds !== null) throw new RateLimitedError(withinWindow(waitSeconds));
}

/** Every attempt counts, also one for an address that is taken: the answer 409 tells that the account exists. */
export async function signupUser(
  pool: Pool,
  input: SignupInput,
  ip: string,
  limitPerIp: number,
  emailTokenHash?: Buffer,
): Promise<AuthResult> {
  await limitMailsPerIp(pool, ip, limitPerIp);

  const passwordHash = await hashPassword(input.password);
  const sid = generateSessionToken();
  const sessionHash = hashSessionToken(sid);

  try {
    const user = await createUserWithSession(pool, {
      email: input.email,
      passwordHash,
      displayName: input.displayName,
      sessionHash,
      emailTokenHash,
    });
    return { user, sid };
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ConflictError("email_taken", "An account with this email already exists");
    }
    throw err;
  }
}

export async function loginUser(
  pool: Pool,
  log: LogFn,
  input: LoginInput,
  ip: string,
): Promise<AuthResult> {
  const attemptId = await insertLoginAttempt(pool, input.email, ip);
  let keepAttempt = false;
  let attemptDeleted = false;

  try {
    const stats = await getLoginAttemptStats(pool, input.email, ip);
    const retryAfter = computeRetryAfterSeconds(input.email, stats);
    if (retryAfter !== null) {
      await deleteLoginAttempt(pool, attemptId);
      attemptDeleted = true;
      emitFailedLoginLog(log, input.email, ip);
      throw new RateLimitedError(retryAfter);
    }

    const user = await findUserByEmail(pool, input.email);
    const passwordMatches = await argon2.verify(
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
      input.password,
    );

    const sid = generateSessionToken();
    const loggedIn =
      passwordMatches &&
      user?.passwordHash != null &&
      (await createSessionForPassword(pool, hashSessionToken(sid), user.id, user.passwordHash));

    if (!loggedIn) {
      keepAttempt = true;
      emitFailedLoginLog(log, input.email, ip);
      throw new UnauthenticatedError(INVALID_CREDENTIALS_MESSAGE, "invalid_credentials");
    }

    await deleteLoginAttempt(pool, attemptId);
    attemptDeleted = true;

    await deleteExpiredAuthRows(pool);

    return {
      user: { id: user.id, email: user.email, displayName: user.displayName, emailVerified: user.emailVerified },
      sid,
    };
  } catch (err) {
    if (!keepAttempt && !attemptDeleted) {
      try {
        await deleteLoginAttempt(pool, attemptId);
      } catch {
        // Preserve the original failure.
      }
    }
    throw err;
  }
}

export async function authenticateSession(
  pool: Pool,
  rawSid: string,
): Promise<{ user: User; sessionHash: Buffer } | null> {
  const sessionHash = hashSessionToken(rawSid);
  const user = await findLiveSessionUser(pool, sessionHash);
  if (!user) return null;
  return { user, sessionHash };
}

export async function logoutSession(pool: Pool, sessionHash: Buffer): Promise<void> {
  await deleteSession(pool, sessionHash);
}
