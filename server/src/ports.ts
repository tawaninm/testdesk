// What the services need from the outside world. The adapters (Google, GitHub, Resend) implement these, and so do the tests.
import type { components } from "../../shared/api.ts";

export type LoginProvider = components["schemas"]["LoginProvider"];

/** Who the provider says this is. An account is found by (provider, subject), never by the email. */
export interface Identity {
  subject: string;
  /** Google: the email of the account. GitHub: the primary address. Null when the provider names none. */
  email: string | null;
  emailVerified: boolean;
  /** 1 to 80 characters that Postgres can store. Falls back to the GitHub login, then to the part of the email before the @. */
  displayName: string;
}

export interface IdentityProvider {
  authorizeUrl(request: { state: string; codeChallenge: string; redirectUri: string }): string;
  /** Rejects when the provider refuses, breaks or takes longer than 5 seconds. Keeps no access token. */
  fetchIdentity(answer: { code: string; codeVerifier: string; redirectUri: string }): Promise<Identity>;
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  /** Resolves when the mail service took the mail. Rejects when it refuses, breaks or takes longer than 5 seconds. */
  send(mail: Mail): Promise<void>;
}
