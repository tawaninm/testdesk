import express, { type Express } from "express";
import type { Pool } from "pg";
import { createLoginProviders } from "./adapters/loginProviders.ts";
import { csrfOrigin } from "./middleware/csrfOrigin.ts";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.ts";
import { securityHeaders } from "./middleware/securityHeaders.ts";
import { resolveCredential } from "./middleware/session.ts";
import { rejectUnstorableText } from "./middleware/validateBody.ts";
import type { LoginProvider, Mailer } from "./ports.ts";
import { createApiRouter } from "./routes/index.ts";
import { SIGNUPS_PER_IP } from "./services/authService.ts";
import { OAUTH_PER_IP } from "./services/oauthService.ts";

export type LogFn = (line: string) => void;

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

export interface AppConfig {
  pool: Pool;
  /** Origin of the web app, e.g. https://testdesk.vercel.app. Mutating requests must send it (CSRF guard). */
  origin: string;
  /** Structured log sink (one JSON line per call). Defaults to stdout via console.log. */
  log?: LogFn;
  /** Sign-ups and "Send again" together allowed from one IP in 15 minutes. Tests, which all come from one address, set it higher. */
  signupsPerIp?: number;
  /** Google and GitHub, each only when it is set up. One that is missing has no link on the pages and answers 404. */
  oauth?: Partial<Record<LoginProvider, OAuthClient>>;
  /** Starts and callbacks allowed from one IP in 15 minutes. Tests set it higher. */
  oauthPerIp?: number;
  /** Sends the verification mails. Without one no mail goes out, and "Send again" says so. */
  mailer?: Mailer;
  /**
   * Base address of the fake provider (server/test/fake-idp.ts), used instead of Google and GitHub:
   * <base>/google/{authorize,token,userinfo} and <base>/github/{authorize,access_token,user,user/emails}.
   * There anybody can log in as anybody, so createApp throws when this is set and the origin is not on
   * localhost or 127.0.0.1, or when the process runs on Vercel (VERCEL is set).
   */
  fakeIdp?: string;
}

const MAX_JSON_BODY_BYTES = 100 * 1024;
const defaultLog: LogFn = (line) => {
  console.log(line);
};

function assertFakeIdpAllowed(origin: string): void {
  if (process.env.VERCEL) {
    throw new Error("fakeIdp must not be used on Vercel");
  }
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new Error("fakeIdp requires a localhost or 127.0.0.1 origin");
  }
  const isLocal =
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (!isLocal) {
    throw new Error("fakeIdp is only allowed on a localhost or 127.0.0.1 origin");
  }
}

/**
 * Builds the API. Contract: contract/openapi.yaml, mounted under /api.
 * Middleware order: headers -> credential resolution (400 two_credentials) -> CSRF Origin (403)
 * -> JSON parse (400) / 100 KB limit (413) -> text Postgres cannot store (400)
 * -> API routes (auth 401/429 -> schema validation 400 -> handler) -> 404 not_found -> errorHandler.
 */
export function createApp(config: AppConfig): Express {
  if (config.fakeIdp) {
    assertFakeIdpAllowed(config.origin);
  }

  const app = express();
  const log = config.log ?? defaultLog;
  const providers = createLoginProviders(config);

  // ponytail: Vercel sits one proxy hop in front of Express and sets X-Forwarded-For; trust exactly one hop.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(resolveCredential);
  app.use(csrfOrigin(config.origin));
  app.use(express.json({ limit: MAX_JSON_BODY_BYTES, strict: false }));
  app.use(rejectUnstorableText);

  app.use(
    "/api",
    createApiRouter({
      pool: config.pool,
      log,
      origin: config.origin,
      signupsPerIp: config.signupsPerIp ?? SIGNUPS_PER_IP,
      providers,
      oauthPerIp: config.oauthPerIp ?? OAUTH_PER_IP,
      mailer: config.mailer,
      dispatch: app,
    }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(log));

  return app;
}
