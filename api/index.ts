// Vercel entry: only wires config into the app. All logic lives in server/.
import { createResendMailer, reachesEverybody } from "../server/src/adapters/resendMailer.ts";
import { createApp, type AppConfig } from "../server/src/app.ts";
import { createPool } from "../server/src/db.ts";

const {
  DATABASE_URL,
  APP_ORIGIN,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GITHUB_CLIENT_ID,
  GITHUB_CLIENT_SECRET,
  RESEND_API_KEY,
  MAIL_FROM,
} = process.env;
if (!DATABASE_URL || !APP_ORIGIN) throw new Error("DATABASE_URL and APP_ORIGIN must be set");

const oauth: AppConfig["oauth"] = {};
if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET) {
  oauth.google = { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET };
}
if (GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET) {
  oauth.github = { clientId: GITHUB_CLIENT_ID, clientSecret: GITHUB_CLIENT_SECRET };
}

// A sender that reaches only ourselves counts as no mail at all, so nobody is told to wait for one
const mailer =
  RESEND_API_KEY && MAIL_FROM && reachesEverybody(MAIL_FROM)
    ? createResendMailer({ apiKey: RESEND_API_KEY, from: MAIL_FROM })
    : undefined;

export default createApp({ pool: createPool(DATABASE_URL), origin: APP_ORIGIN, oauth, mailer });
