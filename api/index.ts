// Vercel entry: only wires config into the app. All logic lives in server/.
import { createApp, type AppConfig } from "../server/src/app.ts";
import { createPool } from "../server/src/db.ts";

const {
  DATABASE_URL,
  APP_ORIGIN,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GITHUB_CLIENT_ID,
  GITHUB_CLIENT_SECRET,
} = process.env;
if (!DATABASE_URL || !APP_ORIGIN) throw new Error("DATABASE_URL and APP_ORIGIN must be set");

const oauth: AppConfig["oauth"] = {};
if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET) {
  oauth.google = { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET };
}
if (GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET) {
  oauth.github = { clientId: GITHUB_CLIENT_ID, clientSecret: GITHUB_CLIENT_SECRET };
}

export default createApp({ pool: createPool(DATABASE_URL), origin: APP_ORIGIN, oauth });
