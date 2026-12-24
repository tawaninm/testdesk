// Serves web/dist and the API from one origin on a throwaway database with the demo data, for Cypress and for trying the app by hand.
// Only this computer reaches it, because /fake lets anybody be anybody.
//   npm run build && npm run start:local      -> http://localhost:4173, a fresh database on every start
import { readFileSync } from "node:fs";
import express from "express";
import pg from "pg";
import { seedDemo } from "../server/demo/seed.ts";
import { createApp } from "../server/src/app.ts";
import { captureMail } from "../server/test/captured-mail.ts";
import { createFakeIdp, FAKE_CLIENTS } from "../server/test/fake-idp.ts";
import { startThrowawayDb } from "../server/test/throwaway-db.ts";

const port = Number(process.env.PORT ?? 4173);
const origin = `http://localhost:${port}`;
const db = await startThrowawayDb();
const pool = new pg.Pool({ connectionString: db.url, max: db.poolMax });
await seedDemo(pool);
const mailer = captureMail();
const api = createApp({ pool, origin, signupsPerIp: Infinity, oauth: FAKE_CLIENTS, oauthPerIp: Infinity, mailer, fakeIdp: `${origin}/fake` });

// The headers Vercel puts on the pages, so the browser tests run under the same Content-Security-Policy
const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { headers: { headers: { key: string; value: string }[] }[] };
const pageHeaders = vercel.headers.flatMap((rule) => rule.headers);

const app = express();
app.use((req, res, next) => (req.path.startsWith("/api/") ? api(req, res) : next()));
// Google, GitHub and the mailbox, only here: the deployed app (api/index.ts) has none of these routes
app.get("/fake/mail", (req, res) => res.json(mailer.to(String(req.query.to))));
app.post("/fake/verified", async (req, res) => {
  await pool.query("update users set email_verified_at = now() where email = $1", [String(req.query.email)]);
  res.status(204).end();
});
app.use("/fake", createFakeIdp(origin).router);
app.use((_req, res, next) => {
  for (const { key, value } of pageHeaders) res.setHeader(key, value);
  next();
});
app.use(express.static("web/dist"));
app.use((_req, res) => res.sendFile("index.html", { root: "web/dist" })); // SPA routes
app.listen(port, "localhost", () => console.log(`testdesk on ${origin}`));
