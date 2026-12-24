// Google and GitHub behind the port IdentityProvider.
import type { AppConfig, OAuthClient } from "../app.ts";
import type { Identity, IdentityProvider, LoginProvider } from "../ports.ts";

const TIMEOUT_MS = 5_000;
const MAX_DISPLAY_NAME = 80;

const ENDPOINTS = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    userinfo: "https://openidconnect.googleapis.com/v1/userinfo",
  },
  github: {
    authorize: "https://github.com/login/oauth/authorize",
    token: "https://github.com/login/oauth/access_token",
    user: "https://api.github.com/user",
    emails: "https://api.github.com/user/emails",
  },
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanDisplayName(value: unknown): string {
  if (typeof value !== "string") return "";
  const storable = value.replaceAll("\u0000", "").replace(/\p{Surrogate}/gu, "").trim();
  return [...storable].slice(0, MAX_DISPLAY_NAME).join("");
}

function pickDisplayName(candidates: readonly unknown[]): string {
  for (const candidate of candidates) {
    const cleaned = cleanDisplayName(candidate);
    if (cleaned.length > 0) return cleaned;
  }
  return "User";
}

async function fetchJson(
  provider: LoginProvider,
  step: string,
  url: string,
  init: RequestInit,
): Promise<{ status: number; data: unknown }> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error(`${provider} ${step} failed (${init.signal?.aborted ? "timeout" : "network error"})`);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`${provider} ${step} failed (HTTP ${res.status})`);
  }
  try {
    return { status: res.status, data: await res.json() };
  } catch {
    throw new Error(`${provider} ${step} returned invalid JSON (HTTP ${res.status})`);
  }
}

async function exchangeToken(
  provider: LoginProvider,
  tokenUrl: string,
  params: URLSearchParams,
  signal: AbortSignal,
): Promise<string> {
  const { status, data } = await fetchJson(provider, "token", tokenUrl, {
    method: "POST",
    headers: { Accept: "application/json" },
    body: params,
    signal,
  });
  if (!isRecord(data) || data.error !== undefined || typeof data.access_token !== "string" || data.access_token.length === 0) {
    throw new Error(`${provider} token refused (HTTP ${status})`);
  }
  return data.access_token;
}

function createGoogleProvider(client: OAuthClient, fakeBase?: string): IdentityProvider {
  const urls = fakeBase
    ? {
        authorize: `${fakeBase}/google/authorize`,
        token: `${fakeBase}/google/token`,
        userinfo: `${fakeBase}/google/userinfo`,
      }
    : ENDPOINTS.google;

  return {
    authorizeUrl({ state, codeChallenge, redirectUri }) {
      const params = new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });
      return `${urls.authorize}?${params.toString()}`;
    },

    async fetchIdentity({ code, codeVerifier, redirectUri }): Promise<Identity> {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const accessToken = await exchangeToken(
        "google",
        urls.token,
        new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
          client_id: client.clientId,
          client_secret: client.clientSecret,
        }),
        signal,
      );

      const { status, data } = await fetchJson("google", "userinfo", urls.userinfo, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal,
      });
      if (!isRecord(data) || typeof data.sub !== "string" || data.sub.length === 0) {
        throw new Error(`google userinfo missing subject (HTTP ${status})`);
      }

      const email = typeof data.email === "string" && data.email.length > 0 ? data.email : null;
      return {
        subject: data.sub,
        email,
        emailVerified: email !== null && data.email_verified === true,
        displayName: pickDisplayName([data.name, email?.split("@")[0], data.sub]),
      };
    },
  };
}

function createGithubProvider(client: OAuthClient, fakeBase?: string): IdentityProvider {
  const urls = fakeBase
    ? {
        authorize: `${fakeBase}/github/authorize`,
        token: `${fakeBase}/github/access_token`,
        user: `${fakeBase}/github/user`,
        emails: `${fakeBase}/github/user/emails`,
      }
    : ENDPOINTS.github;

  return {
    authorizeUrl({ state, codeChallenge, redirectUri }) {
      const params = new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: redirectUri,
        scope: "read:user user:email",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });
      return `${urls.authorize}?${params.toString()}`;
    },

    async fetchIdentity({ code, codeVerifier, redirectUri }): Promise<Identity> {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const accessToken = await exchangeToken(
        "github",
        urls.token,
        new URLSearchParams({
          code,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
          client_id: client.clientId,
          client_secret: client.clientSecret,
        }),
        signal,
      );

      const headers = {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "User-Agent": "testdesk",
      };
      const [userRes, emailsRes] = await Promise.all([
        fetchJson("github", "user", urls.user, { headers, signal }),
        fetchJson("github", "emails", urls.emails, { headers, signal }),
      ]);

      if (!isRecord(userRes.data) || typeof userRes.data.id !== "number" || !Number.isFinite(userRes.data.id)) {
        throw new Error(`github user missing subject (HTTP ${userRes.status})`);
      }
      if (!Array.isArray(emailsRes.data)) {
        throw new Error(`github emails invalid response (HTTP ${emailsRes.status})`);
      }

      const subject = String(userRes.data.id);
      const primary = emailsRes.data.find((entry): entry is Record<string, unknown> => isRecord(entry) && entry.primary === true);
      const email = primary && typeof primary.email === "string" && primary.email.length > 0 ? primary.email : null;
      return {
        subject,
        email,
        emailVerified: email !== null && primary?.verified === true,
        displayName: pickDisplayName([userRes.data.name, userRes.data.login, email?.split("@")[0], subject]),
      };
    },
  };
}

/** The providers that are set up, Google first. With `fakeIdp` they talk to the fake one (see AppConfig). */
export function createLoginProviders(config: Pick<AppConfig, "oauth" | "fakeIdp">): Partial<Record<LoginProvider, IdentityProvider>> {
  const fakeBase = config.fakeIdp?.replace(/\/$/, "");
  const providers: Partial<Record<LoginProvider, IdentityProvider>> = {};
  if (config.oauth?.google) providers.google = createGoogleProvider(config.oauth.google, fakeBase);
  if (config.oauth?.github) providers.github = createGithubProvider(config.oauth.github, fakeBase);
  return providers;
}
