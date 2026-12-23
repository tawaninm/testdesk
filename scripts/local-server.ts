// Serves web/dist and the API from one origin on a throwaway database with the demo data, for Cypress and for trying the app by hand.
//   npm run build && npm run start:local      -> http://localhost:4173, a fresh database on every start
import express from "express";
import pg from "pg";
import { seedDemo } from "../server/demo/seed.ts";
import { createApp } from "../server/src/app.ts";
import { startThrowawayDb } from "../server/test/throwaway-db.ts";

const port = Number(process.env.PORT ?? 4173);
const origin = `http://localhost:${port}`;
const db = await startThrowawayDb();
const pool = new pg.Pool({ connectionString: db.url, max: db.poolMax });
await seedDemo(pool);
const api = createApp({ pool, origin, signupsPerIp: Infinity });

const app = express();
app.use((req, res, next) => (req.path.startsWith("/api/") ? api(req, res) : next()));
app.use(express.static("web/dist"));
app.use((_req, res) => res.sendFile("index.html", { root: "web/dist" })); // SPA routes
app.listen(port, () => console.log(`testdesk on ${origin}`));
