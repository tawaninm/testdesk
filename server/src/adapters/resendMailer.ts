// Resend behind the port Mailer: one POST per mail, no SDK.
import type { Mailer } from "../ports.ts";

const DEFAULT_ENDPOINT = "https://api.resend.com/emails";
const TIMEOUT_MS = 5_000;

export interface ResendConfig {
  apiKey: string;
  /** Sender, e.g. "testdesk <onboarding@resend.dev>" */
  from: string;
  /** Only tests set it. */
  endpoint?: string;
}

/** Without a domain of our own the sender is one of resend.dev, and Resend delivers only to the owner of the account. */
export function reachesEverybody(from: string): boolean {
  return !/[@.]resend\.dev\s*>?\s*$/i.test(from);
}

export function createResendMailer(config: ResendConfig): Mailer {
  const endpoint = config.endpoint ?? DEFAULT_ENDPOINT;

  return {
    async send(mail) {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      let res: Response;
      try {
        res = await fetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: config.from,
            to: mail.to,
            subject: mail.subject,
            text: mail.text,
            html: mail.html,
          }),
          signal,
        });
      } catch {
        throw new Error(`Resend failed (${signal.aborted ? "timeout" : "network error"})`);
      }

      // Discard the body without reading it: Resend's 403 names the account owner's address.
      await res.body?.cancel().catch(() => {});
      if (!res.ok) {
        throw new Error(`Resend failed (HTTP ${res.status})`);
      }
    },
  };
}
