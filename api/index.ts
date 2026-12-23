// Vercel entry: only wires config into the app. All logic lives in server/.
import { createApp } from "../server/src/app.ts";
import { createPool } from "../server/src/db.ts";

const { DATABASE_URL, APP_ORIGIN } = process.env;
if (!DATABASE_URL || !APP_ORIGIN) throw new Error("DATABASE_URL and APP_ORIGIN must be set");

export default createApp({ pool: createPool(DATABASE_URL), origin: APP_ORIGIN });
