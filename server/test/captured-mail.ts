// A mail service that keeps the mails instead of sending them, so tests can read the link.
import type { Mail, Mailer } from "../src/ports.ts";

export interface CapturedMail extends Mailer {
  /** The mails to this address, oldest first. */
  to(email: string): Mail[];
  /** While true, sending fails, as it does at Resend for an address it does not deliver to. */
  broken: boolean;
}

export function captureMail(): CapturedMail {
  const sent: Mail[] = [];
  return {
    broken: false,
    async send(mail) {
      if (this.broken) throw new Error("the mail service refused");
      sent.push(mail);
    },
    to: (email) => sent.filter((mail) => mail.to.toLowerCase() === email.toLowerCase()),
  };
}

/** The token in the link of a verification mail. */
export function tokenIn(mail: Mail | undefined): string {
  const token = /\/verify-email#token=([\w-]+)/.exec(mail?.text ?? "")?.[1];
  if (!token) throw new Error(`no verification link in ${mail ? `"${mail.text}"` : "a mail that never came"}`);
  return token;
}
