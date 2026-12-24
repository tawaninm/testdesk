import { createHash, randomBytes } from "node:crypto";
import { posix } from "node:path";
import type { Pool } from "pg";
import type { LogFn } from "../app.ts";
import { isDatabaseUnavailableError } from "../errors.ts";
import type { IdentityProvider, LoginProvider } from "../ports.ts";
import {
  completeOAuthLogin,
  consumeOAuthState,
  insertOAuthState,
  takeOAuthAttempt,
} from "../repositories/oauthRepository.ts";
import { generateSessionToken, hashSessionToken } from "./authService.ts";

export const OAUTH_PER_IP = 40;
export const OAUTH_COOKIE_NAME = "__Host-oauth";

const OAUTH_TOKEN_BYTES = 32;
const OAUTH_COOKIE_MAX_AGE_SECONDS = 600;
const MAX_NEXT_LENGTH = 2_000;
const PROVIDER_ORDER: readonly LoginProvider[] = ["google", "github"];

export type ConfiguredProviders = Partial<Record<LoginProvider, IdentityProvider>>;

type OAuthFailureReason = "cancelled" | "expired" | "unverified" | "taken" | "limited" | "failed";

export interface StartOAuthResult {
  location: string;
  cookie?: string;
}

export interface FinishOAuthResult {
  location: string;
  sid?: string;
}

export interface FinishOAuthInput {
  query: {
    state?: unknown;
    code?: unknown;
    error?: unknown;
  };
  verifier: string | null;
  ip: string;
}

export interface OAuthContext {
  pool: Pool;
  log: LogFn;
  origin: string;
  oauthPerIp: number;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function randomToken(): string {
  return randomBytes(OAUTH_TOKEN_BYTES).toString("base64url");
}

function singleQueryParam(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function formatOAuthCookie(verifier: string): string {
  return `${OAUTH_COOKIE_NAME}=${verifier}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${OAUTH_COOKIE_MAX_AGE_SECONDS}`;
}

export function formatClearOAuthCookie(): string {
  return `${OAUTH_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

export function listConfiguredProviders(providers: ConfiguredProviders): LoginProvider[] {
  return PROVIDER_ORDER.filter((name) => Object.hasOwn(providers, name) && providers[name] !== undefined);
}

export function resolveProvider(
  providers: ConfiguredProviders,
  rawName: unknown,
): { provider: LoginProvider; client: IdentityProvider } | null {
  if (rawName !== "google" && rawName !== "github") return null;
  if (!Object.hasOwn(providers, rawName)) return null;
  const client = providers[rawName];
  if (!client) return null;
  return { provider: rawName, client };
}

function callbackUri(origin: string, provider: LoginProvider): string {
  return `${origin}/api/auth/oauth/${provider}/callback`;
}

function loginFailureUrl(origin: string, reason: OAuthFailureReason, next?: string): string {
  const params = new URLSearchParams({ oauth: reason });
  if (next && next !== "/") {
    params.set("next", next);
  }
  return `${origin}/login?${params.toString()}`;
}

function failureMessage(err: unknown): string {
  if (isDatabaseUnavailableError(err)) return "Database unavailable";
  if (err instanceof Error && err.message.length > 0) return err.message;
  return "OAuth login failed";
}

function emitOAuthFailedLog(log: LogFn, provider: LoginProvider, ip: string, message: string): void {
  log(
    JSON.stringify({
      event: "oauth_failed",
      provider,
      ip,
      at: new Date().toISOString(),
      message,
    }),
  );
}

function sanitizeNext(rawNext: unknown, origin: string): string {
  if (typeof rawNext !== "string" || rawNext.length === 0 || rawNext.length > MAX_NEXT_LENGTH) {
    return "/";
  }
  if (!rawNext.startsWith("/") || rawNext.includes("\0")) {
    return "/";
  }

  let appOrigin: string;
  let parsed: URL;
  try {
    appOrigin = new URL(origin).origin;
    parsed = new URL(rawNext, appOrigin);
  } catch {
    return "/";
  }

  if (parsed.origin !== appOrigin || parsed.pathname.startsWith("//")) {
    return "/";
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return "/";
  }

  const normalizedPath = posix.normalize(decodedPath).toLowerCase();
  if (normalizedPath === "/api" || normalizedPath.startsWith("/api/")) {
    return "/";
  }

  // A mail link carries its token in the hash; it must not reach the database or the address of the provider's answer
  const isMailLink = /^\/verify-email\/?$/.test(normalizedPath);
  return `${parsed.pathname}${parsed.search}${isMailLink ? "" : parsed.hash}`;
}

export async function startOAuthLogin(
  ctx: OAuthContext,
  provider: LoginProvider,
  client: IdentityProvider,
  rawNext: unknown,
  ip: string,
): Promise<StartOAuthResult> {
  try {
    const allowed = await takeOAuthAttempt(ctx.pool, ip, ctx.oauthPerIp);
    if (!allowed) {
      return { location: loginFailureUrl(ctx.origin, "limited") };
    }

    const next = sanitizeNext(rawNext, ctx.origin);
    const state = randomToken();
    const codeVerifier = randomToken();
    const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");

    await insertOAuthState(ctx.pool, {
      stateHash: sha256(state),
      provider,
      browserHash: sha256(codeVerifier),
      next,
    });

    const location = client.authorizeUrl({
      state,
      codeChallenge,
      redirectUri: callbackUri(ctx.origin, provider),
    });

    return { location, cookie: formatOAuthCookie(codeVerifier) };
  } catch (err) {
    emitOAuthFailedLog(ctx.log, provider, ip, failureMessage(err));
    return { location: loginFailureUrl(ctx.origin, "failed") };
  }
}

export async function finishOAuthLogin(
  ctx: OAuthContext,
  provider: LoginProvider,
  client: IdentityProvider,
  input: FinishOAuthInput,
): Promise<FinishOAuthResult> {
  let next: string | undefined;

  try {
    const allowed = await takeOAuthAttempt(ctx.pool, input.ip, ctx.oauthPerIp);
    if (!allowed) {
      return { location: loginFailureUrl(ctx.origin, "limited") };
    }

    const state = singleQueryParam(input.query.state);
    if (!state || !input.verifier) {
      return { location: loginFailureUrl(ctx.origin, "expired") };
    }

    const storedNext = await consumeOAuthState(
      ctx.pool,
      sha256(state),
      provider,
      sha256(input.verifier),
    );
    if (storedNext === null) {
      return { location: loginFailureUrl(ctx.origin, "expired") };
    }
    next = storedNext;

    if (input.query.error !== undefined) {
      if (input.query.error === "access_denied") {
        return { location: loginFailureUrl(ctx.origin, "cancelled", next) };
      }
      emitOAuthFailedLog(ctx.log, provider, input.ip, "Provider returned an error");
      return { location: loginFailureUrl(ctx.origin, "failed", next) };
    }

    const code = singleQueryParam(input.query.code);
    if (!code) {
      emitOAuthFailedLog(ctx.log, provider, input.ip, "Missing authorization code");
      return { location: loginFailureUrl(ctx.origin, "failed", next) };
    }

    // No database connection or transaction is held while talking to the provider.
    const identity = await client.fetchIdentity({
      code,
      codeVerifier: input.verifier,
      redirectUri: callbackUri(ctx.origin, provider),
    });

    const sid = generateSessionToken();
    const outcome = await completeOAuthLogin(ctx.pool, {
      provider,
      identity,
      sessionHash: hashSessionToken(sid),
    });

    if (outcome.status !== "ok") {
      return { location: loginFailureUrl(ctx.origin, outcome.status, next) };
    }

    return { location: `${ctx.origin}${next}`, sid };
  } catch (err) {
    emitOAuthFailedLog(ctx.log, provider, input.ip, failureMessage(err));
    return { location: loginFailureUrl(ctx.origin, "failed", next) };
  }
}
