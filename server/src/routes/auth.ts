import { Router, type RequestHandler } from "express";
import type { Pool } from "pg";
import type { LogFn } from "../app.ts";
import { NotFoundError, UnauthenticatedError } from "../errors.ts";
import { readCookie } from "../middleware/session.ts";
import { validateBody } from "../middleware/validateBody.ts";
import type { Mailer } from "../ports.ts";
import {
  formatClearSessionCookie,
  formatSessionCookie,
  loginUser,
  logoutSession,
  signupUser,
  type LoginInput,
  type SignupInput,
} from "../services/authService.ts";
import {
  OAUTH_COOKIE_NAME,
  finishOAuthLogin,
  formatClearOAuthCookie,
  listConfiguredProviders,
  resolveProvider,
  startOAuthLogin,
  type ConfiguredProviders,
} from "../services/oauthService.ts";
import {
  createVerificationToken,
  resendVerification,
  sendSignupVerificationMail,
  verifyEmail,
  type VerifyEmailInput,
} from "../services/verificationService.ts";

export interface AuthRouterDeps {
  pool: Pool;
  log: LogFn;
  origin: string;
  requireSession: RequestHandler;
  signupsPerIp: number;
  providers: ConfiguredProviders;
  oauthPerIp: number;
  mailer?: Mailer;
}

export function createAuthRouter({
  pool,
  log,
  origin,
  requireSession,
  signupsPerIp,
  providers,
  oauthPerIp,
  mailer,
}: AuthRouterDeps): Router {
  const router = Router();
  const oauthCtx = { pool, log, origin, oauthPerIp };
  const verificationCtx = { pool, log, origin, mailer, signupsPerIp };

  router.post("/auth/signup", validateBody("post", "/auth/signup"), async (req, res) => {
    const verification = mailer ? createVerificationToken() : undefined;
    const { user, sid } = await signupUser(
      pool,
      req.body as SignupInput,
      req.ip ?? "unknown",
      signupsPerIp,
      verification?.tokenHash,
    );
    if (verification) {
      await sendSignupVerificationMail(verificationCtx, user.email, verification.token);
    }
    res.setHeader("Set-Cookie", formatSessionCookie(sid));
    res.status(201).json(user);
  });

  router.post("/auth/login", validateBody("post", "/auth/login"), async (req, res) => {
    const ip = req.ip ?? "unknown";
    const { user, sid } = await loginUser(pool, log, req.body as LoginInput, ip);
    res.setHeader("Set-Cookie", formatSessionCookie(sid));
    res.status(200).json(user);
  });

  router.post("/auth/logout", requireSession, async (req, res) => {
    if (!req.sessionHash) {
      throw new UnauthenticatedError();
    }
    await logoutSession(pool, req.sessionHash);
    res.setHeader("Set-Cookie", formatClearSessionCookie());
    res.status(204).end();
  });

  router.get("/auth/me", requireSession, (req, res) => {
    if (!req.user) {
      throw new UnauthenticatedError();
    }
    res.status(200).json(req.user);
  });

  router.get("/auth/providers", (_req, res) => {
    res.status(200).json({ providers: listConfiguredProviders(providers), mail: mailer !== undefined });
  });

  router.get("/auth/oauth/:provider/start", async (req, res) => {
    const found = resolveProvider(providers, req.params.provider);
    if (!found) {
      throw new NotFoundError();
    }
    const result = await startOAuthLogin(oauthCtx, found.provider, found.client, req.query.next, req.ip ?? "unknown");
    if (result.cookie) {
      res.setHeader("Set-Cookie", result.cookie);
    }
    res.redirect(302, result.location);
  });

  router.get("/auth/oauth/:provider/callback", async (req, res) => {
    const found = resolveProvider(providers, req.params.provider);
    if (!found) {
      throw new NotFoundError();
    }
    const result = await finishOAuthLogin(oauthCtx, found.provider, found.client, {
      query: { state: req.query.state, code: req.query.code, error: req.query.error },
      verifier: readCookie(req.headers.cookie, OAUTH_COOKIE_NAME),
      ip: req.ip ?? "unknown",
    });
    const cookies = result.sid
      ? [formatSessionCookie(result.sid), formatClearOAuthCookie()]
      : formatClearOAuthCookie();
    res.setHeader("Set-Cookie", cookies);
    res.redirect(302, result.location);
  });

  router.post(
    "/auth/verify-email",
    requireSession,
    validateBody("post", "/auth/verify-email"),
    async (req, res) => {
      if (!req.user || !req.sessionHash) {
        throw new UnauthenticatedError();
      }
      const user = await verifyEmail(pool, req.user.id, req.sessionHash, (req.body as VerifyEmailInput).token);
      res.status(200).json(user);
    },
  );

  router.post("/auth/verify-email/resend", requireSession, async (req, res) => {
    if (!req.user) {
      throw new UnauthenticatedError();
    }
    await resendVerification(verificationCtx, req.user, req.ip ?? "unknown");
    res.status(204).end();
  });

  return router;
}
