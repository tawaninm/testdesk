// Resend behind the port Mailer: one POST per mail, no SDK.
import type { Mailer } from "../ports.ts";

export interface ResendConfig {
  apiKey: string;
  /** Sender, e.g. "testdesk <onboarding@resend.dev>" */
  from: string;
  /** Only tests set it. */
  endpoint?: string;
}

export function createResendMailer(config: ResendConfig): Mailer {
  void config;
  throw new Error("not implemented");
}
