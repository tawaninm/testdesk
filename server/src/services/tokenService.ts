import type { Pool } from "pg";
import type { components } from "../../../shared/api.ts";
import type { LogFn } from "../app.ts";
import { NotFoundError, RateLimitedError, UnauthenticatedError } from "../errors.ts";
import {
  authenticateTokenRow,
  insertTokenRow,
  listActiveTokenRows,
  revokeTokenRow,
  type TokenScope,
} from "../repositories/tokenRepository.ts";
import { toIsoString } from "../rows.ts";
import { generateSessionToken, hashSessionToken, type User } from "./authService.ts";
import { isValidUuid, type ProjectMembership } from "./projectService.ts";

export type ApiToken = components["schemas"]["ApiToken"];
export type ApiTokenInput = components["schemas"]["ApiTokenInput"];
export type NewApiToken = components["schemas"]["NewApiToken"];
export type { TokenScope };

export interface TokenAuthResult {
  user: User;
  project: ProjectMembership;
  scope: TokenScope;
}

const TOKEN_VALUE_PREFIX = "td_";
const TOKEN_DISPLAY_PREFIX_LENGTH = 9;
const TOKEN_RATE_LIMIT_PER_MINUTE = 120;
const TOKEN_WINDOW_SECONDS = 60;

function emitTokenLog(
  log: LogFn,
  event: "token_created" | "token_revoked",
  scope: TokenScope,
  prefix: string,
  projectId: string,
  userId: string,
): void {
  log(
    JSON.stringify({
      event,
      scope,
      prefix,
      projectId,
      userId,
      at: new Date().toISOString(),
    }),
  );
}

export async function listTokens(pool: Pool, projectId: string): Promise<ApiToken[]> {
  const rows = await listActiveTokenRows(pool, projectId);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    scope: row.scope,
    prefix: row.prefix,
    createdBy: row.createdBy,
    createdAt: toIsoString(row.createdAt),
    lastUsedAt: row.lastUsedAt === null ? null : toIsoString(row.lastUsedAt),
  }));
}

export async function createToken(
  pool: Pool,
  log: LogFn,
  projectId: string,
  user: User,
  sessionHash: Buffer,
  input: ApiTokenInput,
): Promise<NewApiToken> {
  const token = `${TOKEN_VALUE_PREFIX}${generateSessionToken()}`;
  const prefix = token.slice(0, TOKEN_DISPLAY_PREFIX_LENGTH);
  const tokenHash = hashSessionToken(token);

  const row = await insertTokenRow(pool, {
    projectId,
    name: input.name,
    scope: input.scope,
    tokenHash,
    prefix,
    createdBy: user.id,
    sessionHash,
  });
  if (row === "session_ended") throw new UnauthenticatedError();
  if (row === "not_owner") throw new NotFoundError();

  emitTokenLog(log, "token_created", row.scope, row.prefix, projectId, user.id);

  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    prefix: row.prefix,
    createdBy: user.displayName,
    createdAt: toIsoString(row.createdAt),
    lastUsedAt: row.lastUsedAt === null ? null : toIsoString(row.lastUsedAt),
    token,
  };
}

export async function revokeToken(
  pool: Pool,
  log: LogFn,
  projectId: string,
  tokenId: string,
  actorUserId: string,
): Promise<void> {
  if (!isValidUuid(tokenId)) {
    throw new NotFoundError();
  }

  const revoked = await revokeTokenRow(pool, projectId, tokenId);
  if (!revoked) {
    throw new NotFoundError();
  }

  emitTokenLog(log, "token_revoked", revoked.scope, revoked.prefix, projectId, actorUserId);
}

export async function authenticateToken(
  pool: Pool,
  rawToken: string,
): Promise<TokenAuthResult | null> {
  if (rawToken.length === 0) {
    return null;
  }

  const row = await authenticateTokenRow(pool, hashSessionToken(rawToken), TOKEN_RATE_LIMIT_PER_MINUTE);
  if (!row) {
    return null;
  }

  if (row.windowCount > TOKEN_RATE_LIMIT_PER_MINUTE) {
    const retryAfter = Math.min(TOKEN_WINDOW_SECONDS, Math.max(1, Math.ceil(row.retrySecs)));
    throw new RateLimitedError(retryAfter, "API token rate limit exceeded", "token_rate_limited");
  }

  return {
    user: {
      id: row.userId,
      email: row.email,
      displayName: row.displayName,
      emailVerified: row.emailVerified,
    },
    project: {
      projectId: row.projectId,
      role: row.role,
    },
    scope: row.scope,
  };
}
