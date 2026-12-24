// AC1 (signup, login, logout, me; one message for a wrong password and an unknown email),
// with the A04 and A07 checks from docs/test-plan.md that live in this file.
import { describe, expect, it } from "vitest";
import { anon, Client, ok, PASSWORD, pool, sha256, sidFrom, signup, uniqueEmail, type S } from "./helpers.ts";

describe("auth", () => {
  it("signup returns the user and a session cookie with safe flags", async () => {
    const { user, email, setCookie } = await signup("Ploy", { verified: false });
    expect(user).toEqual({ id: expect.any(String), email, displayName: "Ploy", emailVerified: false });
    const sid = setCookie.find((c) => c.startsWith("sid="))!;
    expect(sid).toMatch(/HttpOnly/i);
    expect(sid).toMatch(/Secure/i);
    expect(sid).toMatch(/SameSite=Lax/i);
    expect(sid).toMatch(/Max-Age=604800/i);
  });

  it("me returns the logged-in user; no cookie gives 401", async () => {
    const { client, user } = await signup();
    expect(ok<S["User"]>(await client.get("/auth/me"), 200)).toEqual(user);
    ok(await anon.get("/auth/me"), 401);
  });

  it("login gives a new session each time, and the email ignores case", async () => {
    const { client, email } = await signup();
    const res = await anon.post("/auth/login", { email, password: PASSWORD });
    ok(res, 200);
    const again = await anon.post("/auth/login", { email: email.toUpperCase(), password: PASSWORD });
    ok(again, 200);
    expect(new Set([client.sid, sidFrom(res), sidFrom(again)]).size).toBe(3);
  });

  it("wrong password and unknown email get the same 401 and message", async () => {
    const { email } = await signup();
    const wrong = await anon.post("/auth/login", { email, password: "not the password" });
    const unknown = await anon.post("/auth/login", { email: uniqueEmail(), password: PASSWORD });
    ok(wrong, 401);
    ok(unknown, 401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("logout ends the session; the old cookie no longer works", async () => {
    const { client } = await signup();
    ok(await client.post("/auth/logout"), 204);
    ok(await client.get("/auth/me"), 401);
  });

  it("a log-in clears sessions that have ended and login attempts that no longer count", async () => {
    const { user, email } = await signup();
    await pool.query("insert into sessions (id, user_id, expires_at) values ($1, $2, now() - interval '1 minute')", [sha256("old"), user.id]);
    await pool.query("insert into login_attempts (email, ip, at) values ($1, '198.51.100.50', now() - interval '16 minutes')", [email]);
    ok(await anon.post("/auth/login", { email, password: PASSWORD }), 200);
    expect((await pool.query("select from sessions where id = $1", [sha256("old")])).rowCount).toBe(0);
    expect((await pool.query("select from login_attempts where email = $1", [email])).rowCount).toBe(0);
    expect((await pool.query("select from sessions where user_id = $1", [user.id])).rowCount).toBe(2);
  });

  it("the database keeps only a sha256 of the session and a hashed password", async () => {
    const { client, user } = await signup();
    ok(await client.get("/auth/me"), 200);
    const sessions = await pool.query<{ id: Buffer }>("select id from sessions where user_id = $1", [user.id]);
    expect(sessions.rows.map((r) => r.id.toString("hex"))).toContain(sha256(client.sid!).toString("hex"));
    const u = await pool.query<{ password_hash: string }>("select password_hash from users where id = $1", [user.id]);
    expect(u.rows[0]!.password_hash).toMatch(/^\$(argon2id|2[aby])\$/);
  });

  it("an email can sign up once, ignoring case", async () => {
    const { email } = await signup();
    ok(await anon.post("/auth/signup", { email: email.toUpperCase(), password: PASSWORD, displayName: "Twin" }), 409);
  });

  it("a password under 10 characters is refused with a field message", async () => {
    const res = await anon.post("/auth/signup", { email: uniqueEmail(), password: "short", displayName: "X" });
    expect(ok<S["Error"]>(res, 400).error.fields).toHaveProperty("password");
  });

  it("a made-up cookie is 401", async () => {
    ok(await new Client("bm90LWEtcmVhbC1zZXNzaW9u").get("/auth/me"), 401);
  });
});
