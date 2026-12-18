// Vercel entry: only wires config into the app. All logic lives in server/.
import pg from "pg";
import { createApp } from "../server/src/app.ts";

const { DATABASE_URL, APP_ORIGIN } = process.env;
if (!DATABASE_URL || !APP_ORIGIN) throw new Error("DATABASE_URL and APP_ORIGIN must be set");

export default createApp({ pool: new pg.Pool({ connectionString: DATABASE_URL, max: 3 }), origin: APP_ORIGIN });
