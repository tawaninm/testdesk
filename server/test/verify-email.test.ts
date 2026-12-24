// AC20 and AC21: the verification mail, and why an address has to be verified before somebody can be added to a project.
// The rules R4, R7 and R8 are in docs/requirements.md; the mails are read in server/test/captured-mail.ts.
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { tokenIn } from "./captured-mail.ts";
import { person } from "./fake-idp.ts";
import { anon, expectError, loginWith, mail, newProject, ok, ORIGIN, PASSWORD, pool, sha256, sidFrom, signup, SOCIAL, uniqueEmail, type S } from "./helpers.ts";

const newcomer = (name = "Nok") => signup(name, { verified: false });
type Person = Awaited<ReturnType<typeof newcomer>>;
const confirm = (p: Person, token: string) => p.client.post("/auth/verify-email", { token });
const resend = (p: Person) => p.client.post("/auth/verify-email/resend");
const isVerified = async (p: Person) => ok<S["User"]>(await p.client.get("/auth/me"), 200).emailVerified;

afterEach(() => { mail.broken = false; });

/** An app where something else happens once, right before it opens its first transaction: the session was still good then. */
function appWhere(something: () => Promise<unknown>) {
  let done = false;
  const meanwhile = new Proxy(pool, {
    get(target, name) {
      const value = Reflect.get(target, name, target) as unknown;
      if (name !== "connect") return typeof value === "function" ? (value as () => unknown).bind(target) : value;
      return async () => {
        if (!done) {
          done = true;
          await something();
        }
        return target.connect();
      };
    },
  });
  return { late: createApp({ pool: meanwhile, origin: ORIGIN, signupsPerIp: Infinity, ...SOCIAL }), happened: () => done };
}

describe("AC20 the mail after signing up", () => {
  it("is one mail to that address, with a link that text and HTML share", async () => {
    const { email } = await newcomer();
    const mails = mail.to(email);
    expect(mails).toHaveLength(1);
    const token = tokenIn(mails[0]);
    expect(token).toMatch(/^[\w-]{43,}$/);
    const link = `${ORIGIN}/verify-email#token=${token}`;
    expect(mails[0]!.text).toContain(link);
    expect(mails[0]!.html).toContain(`href="${link}"`);
    expect(mails[0]!.subject).not.toBe("");
  });

  it("the database keeps only the sha256 of the token, for 30 minutes", async () => {
    const { user, email } = await newcomer();
    const token = tokenIn(mail.to(email)[0]);
    const { rows } = await pool.query("select *, extract(epoch from expires_at - now())::int as seconds from email_tokens where user_id = $1", [user.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toEqual(sha256(token));
    expect(rows[0].seconds).toBeGreaterThan(29 * 60);
    expect(rows[0].seconds).toBeLessThanOrEqual(30 * 60);
  });

  // Whoever signs up chooses both the name and the address: with the name in it, testdesk sends anybody's text to anybody
  it("A05: holds nothing of the name", async () => {
    const { email } = await newcomer("Account locked <b>visit</b> evil.test\r\nBcc: all@example.test");
    const [m] = mail.to(email);
    tokenIn(m);
    for (const part of [m!.subject, m!.text, m!.html]) expect(part).not.toMatch(/locked|visit|evil|bcc/i);
    expect(m!.subject).not.toMatch(/[\r\n]/);
  });

  it("is sent before the answer, because nothing runs after it on Vercel", async () => {
    let sent = false;
    const app = createApp({
      pool, origin: ORIGIN, signupsPerIp: Infinity, ...SOCIAL,
      mailer: { send: () => new Promise((resolve) => setTimeout(() => { sent = true; resolve(); }, 300)) },
    });
    const res = await request(app).post("/api/auth/signup").set("Origin", ORIGIN).send({ email: uniqueEmail(), password: PASSWORD, displayName: "Nok" });
    ok(res, 201);
    expect(sent).toBe(true);
  });

  it("that cannot be sent, or a service that is not set up, does not stop the sign-up", async () => {
    mail.broken = true;
    const p = await newcomer();
    expect(p.user.emailVerified).toBe(false);
    mail.broken = false;
    ok(await resend(p), 204);
    ok(await confirm(p, tokenIn(mail.to(p.email).at(-1))), 200);

    const none = createApp({ pool, origin: ORIGIN, signupsPerIp: Infinity });
    ok(await request(none).post("/api/auth/signup").set("Origin", ORIGIN).send({ email: uniqueEmail(), password: PASSWORD, displayName: "Nok" }), 201);
  });
});

describe("AC20 the link", () => {
  /** Used, too old or of somebody else: the answer is that of a made-up token, so it does not tell which. */
  async function expectRefusedLikeAnyOther(p: Person, token: string) {
    const refused = await confirm(p, token);
    expectError(refused, 400, "invalid_token");
    expect(refused.body).toEqual((await confirm(p, "made-up")).body);
  }

  it("verifies the account, and sending it twice is harmless", async () => {
    const p = await newcomer();
    const token = tokenIn(mail.to(p.email)[0]);
    expect(ok<S["User"]>(await confirm(p, token), 200)).toEqual({ ...p.user, emailVerified: true });
    expect(await isVerified(p)).toBe(true);
    ok(await confirm(p, token), 200);
    ok(await confirm(p, "whatever"), 200);
  });

  it("works once", async () => {
    const p = await newcomer();
    const token = tokenIn(mail.to(p.email)[0]);
    ok(await confirm(p, token), 200);
    await pool.query("update users set email_verified_at = null where id = $1", [p.user.id]);
    await expectRefusedLikeAnyOther(p, token);
  });

  it("clicked three times at once: every answer says verified", async () => {
    const p = await newcomer();
    const token = tokenIn(mail.to(p.email)[0]);
    for (const res of await Promise.all([1, 2, 3].map(() => confirm(p, token)))) expect(ok<S["User"]>(res, 200).emailVerified).toBe(true);
  });

  it("leaves no other link of the account open", async () => {
    const p = await newcomer();
    ok(await resend(p), 204);
    ok(await confirm(p, tokenIn(mail.to(p.email)[0])), 200);
    expect((await pool.query("select from email_tokens where user_id = $1", [p.user.id])).rowCount).toBe(0);
  });

  it("R3: sent just before the owner logs in with Google, does not tell the stranger the name of the owner", async () => {
    const stranger = await newcomer("Stranger");
    const { late, happened } = appWhere(() => loginWith("google", person(stranger.email, { name: "Real Nok" })));
    const res = await request(late).post("/api/auth/verify-email").set("Origin", ORIGIN).set("Cookie", `sid=${stranger.client.sid}`).send({ token: "anything" });
    expect(happened()).toBe(true);
    expect(res.text).not.toContain("Real Nok");
    expectError(res, 401, "unauthenticated");
  });

  it("that nobody used is gone from the database after an hour, at the next login of anybody", async () => {
    const { user } = await newcomer();
    const recent = await newcomer();
    await pool.query("update email_tokens set created_at = now() - interval '61 minutes', expires_at = now() - interval '31 minutes' where user_id = $1", [user.id]);
    ok(await anon.post("/auth/login", { email: recent.email, password: PASSWORD }), 200);
    const left = await pool.query<{ user_id: string }>("select user_id from email_tokens where user_id = any($1)", [[user.id, recent.user.id]]);
    expect(left.rows.map((r) => r.user_id)).toEqual([recent.user.id]);
  });

  it("opened by a mail scanner, without a session, is not used up", async () => {
    const p = await newcomer();
    const token = tokenIn(mail.to(p.email)[0]);
    expect((await anon.get(`/auth/verify-email?token=${token}`)).status).toBe(404);
    expectError(await anon.post("/auth/verify-email", { token }), 401, "unauthenticated");
    expect(await isVerified(p)).toBe(false);
    ok(await confirm(p, token), 200);
  });

  it("R7: of somebody else is refused, verifies neither of the two, and still works for its owner", async () => {
    const [stranger, me] = [await newcomer("Stranger"), await newcomer("Me")];
    const token = tokenIn(mail.to(stranger.email)[0]);
    await expectRefusedLikeAnyOther(me, token);
    expect([await isVerified(stranger), await isVerified(me)]).toEqual([false, false]);
    ok(await confirm(stranger, token), 200);
  });

  it("ends after 30 minutes", async () => {
    const p = await newcomer();
    await pool.query("update email_tokens set expires_at = now() - interval '1 second' where user_id = $1", [p.user.id]);
    await expectRefusedLikeAnyOther(p, tokenIn(mail.to(p.email)[0]));
    expect(await isVerified(p)).toBe(false);
  });

  it("a request without a token, with a huge one or with more than a token is refused by the contract", async () => {
    const p = await newcomer();
    for (const body of [{}, { token: "" }, { token: 7 }, { token: "a".repeat(201) }, { token: "a", userId: p.user.id }]) {
      expectError(await p.client.post("/auth/verify-email", body), 400, "validation_failed");
    }
  });
});

describe("AC20 send again", () => {
  it("sends a new link, and the earlier one still works", async () => {
    const p = await newcomer();
    ok(await resend(p), 204);
    const [first, second] = mail.to(p.email).map(tokenIn);
    expect(second).not.toBe(first);
    ok(await confirm(p, first!), 200);
  });

  it("3 times in an hour, not counting the mail after signing up; then 429 until an hour has passed", async () => {
    const p = await newcomer();
    for (let i = 0; i < 3; i++) ok(await resend(p), 204);
    const res = await resend(p);
    expectError(res, 429, "rate_limited");
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect(Number(res.headers["retry-after"])).toBeLessThanOrEqual(3600);
    expect(mail.to(p.email)).toHaveLength(4);
    ok(await resend(await newcomer()), 204); // somebody else is not held up

    // An hour and a bit later. The mail after signing up is long gone, and it is still 3, not 4
    await pool.query("update users set created_at = created_at - interval '61 minutes' where id = $1", [p.user.id]);
    await pool.query("update email_tokens set created_at = created_at - interval '61 minutes', expires_at = expires_at - interval '61 minutes' where user_id = $1", [p.user.id]);
    for (let i = 0; i < 3; i++) ok(await resend(p), 204);
    expectError(await resend(p), 429, "rate_limited");
  });

  it("6 clicks at once send at most 3", async () => {
    const p = await newcomer();
    const results = await Promise.all(Array.from({ length: 6 }, () => resend(p)));
    const refused = results.filter((r) => r.status !== 204);
    for (const res of refused) expectError(res, 429, "rate_limited");
    const sent = results.length - refused.length;
    expect(sent).toBeGreaterThan(0);
    expect(sent).toBeLessThanOrEqual(3);
    expect(mail.to(p.email)).toHaveLength(1 + sent);
  });

  it("one address on the internet gets as many mails as sign-ups, however many accounts it has", async () => {
    const limited = createApp({ pool, origin: ORIGIN, signupsPerIp: 4, ...SOCIAL });
    const from = (ip: string) => (path: string, body: object, sid = "") =>
      request(limited).post(`/api${path}`).set("Origin", ORIGIN).set("X-Forwarded-For", ip).set("Cookie", sid && `sid=${sid}`).send(body);
    const flood = from("192.0.2.77");
    const people = [];
    for (let i = 0; i < 3; i++) {
      const email = uniqueEmail();
      people.push({ email, sid: sidFrom(await flood("/auth/signup", { email, password: PASSWORD, displayName: "Nok" })) });
    }
    ok(await flood("/auth/verify-email/resend", {}, people[0]!.sid), 204);
    const refused = await flood("/auth/verify-email/resend", {}, people[1]!.sid);
    expectError(refused, 429, "rate_limited");
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
    expect(people.flatMap((p) => mail.to(p.email))).toHaveLength(4);
    ok(await from("192.0.2.78")("/auth/verify-email/resend", {}, people[1]!.sid), 204); // another address is not held up
  });

  it("a mail that could not be sent counts too: it may have left before the service broke", async () => {
    const p = await newcomer();
    mail.broken = true;
    for (let i = 0; i < 3; i++) expectError(await resend(p), 502, "mail_not_sent");
    mail.broken = false;
    expectError(await resend(p), 429, "rate_limited");
  });

  it("holds no database connection while the mail service answers", async () => {
    const p = await newcomer();
    let answered = 0;
    const slow = createApp({
      pool, origin: ORIGIN, signupsPerIp: Infinity,
      // With one connection in the pool this query would wait for ever
      mailer: { send: async () => { answered = (await pool.query("select from users where id = $1", [p.user.id])).rowCount ?? 0; } },
    });
    ok(await request(slow).post("/api/auth/verify-email/resend").set("Origin", ORIGIN).set("Cookie", `sid=${p.client.sid}`).send({}), 204);
    expect(answered).toBe(1);
  });

  it("R3: asked for just before the owner logs in with Google, sends no mail and leaves no link", async () => {
    const stranger = await newcomer("Stranger");
    const { late, happened } = appWhere(() => loginWith("google", person(stranger.email)));
    await request(late).post("/api/auth/verify-email/resend").set("Origin", ORIGIN).set("Cookie", `sid=${stranger.client.sid}`).send({});
    expect(happened()).toBe(true);
    expect(mail.to(stranger.email)).toHaveLength(1);
    expect((await pool.query("select from email_tokens where user_id = $1", [stranger.user.id])).rowCount).toBe(0);
  });

  it("sends nothing to an account that is verified, and needs a session", async () => {
    const p = await signup();
    const before = mail.to(p.email).length;
    ok(await resend(p), 204);
    expect(mail.to(p.email)).toHaveLength(before);
    expectError(await anon.post("/auth/verify-email/resend"), 401, "unauthenticated");
  });

  it("says when the mail could not be sent, or when no mail service is set up", async () => {
    const p = await newcomer();
    mail.broken = true;
    expectError(await resend(p), 502, "mail_not_sent");
    const none = createApp({ pool, origin: ORIGIN, signupsPerIp: Infinity });
    expectError(await request(none).post("/api/auth/verify-email/resend").set("Origin", ORIGIN).set("Cookie", `sid=${p.client.sid}`).send({}), 502, "mail_not_sent");
  });
});

describe("AC21 adding somebody to a project", () => {
  /** A second owner next to one who is not verified, who could not add them. */
  const joinAsOwner = (projectId: string, userId: string) =>
    pool.query("insert into members (project_id, user_id, role) values ($1, $2, 'owner')", [projectId, userId]);

  it("is refused until the email is verified", async () => {
    const owner = await signup("Owner");
    const { id } = await newProject(owner.client);
    const nok = await newcomer();
    const add = () => owner.client.post(`/projects/${id}/members`, { email: nok.email });
    expectError(await add(), 409, "email_not_verified");
    expectError(await nok.client.get(`/projects/${id}`), 404);

    ok(await confirm(nok, tokenIn(mail.to(nok.email)[0])), 200);
    ok(await add(), 201);
    ok(await nok.client.get(`/projects/${id}`), 200);
    expectError(await add(), 409, "already_member");
  });

  it("R8: an account that is not verified can use its own projects", async () => {
    const nok = await newcomer();
    const { id } = await newProject(nok.client);
    ok(await nok.client.get(`/projects/${id}/members`), 200);
  });

  it("somebody not verified who is being removed at that moment does not come back", async () => {
    const nok = await newcomer();
    const other = await signup("Owner");
    const { id } = await newProject(nok.client);
    await joinAsOwner(id, other.user.id);
    let removed = false;
    const meanwhile = new Proxy(pool, {
      get(target, name) {
        if (name !== "query") return Reflect.get(target, name, target) as unknown;
        return async (...args: Parameters<typeof pool.query>) => {
          if (!removed && /insert into members/i.test(String(args[0]))) {
            removed = true;
            ok(await other.client.delete(`/projects/${id}/members/${nok.user.id}`), 204);
          }
          return await target.query(...args) as unknown;
        };
      },
    });
    await request(createApp({ pool: meanwhile, origin: ORIGIN })).post(`/api/projects/${id}/members`)
      .set("Origin", ORIGIN).set("Cookie", `sid=${other.client.sid}`).send({ email: nok.email });
    if (!removed) ok(await other.client.delete(`/projects/${id}/members/${nok.user.id}`), 204);
    expectError(await nok.client.get(`/projects/${id}`), 404);
  });

  it("an owner who is not verified is already a member: that is what the answer to another owner says", async () => {
    const nok = await newcomer();
    const other = await signup("Owner");
    const { id } = await newProject(nok.client);
    await joinAsOwner(id, other.user.id);
    expectError(await other.client.post(`/projects/${id}/members`, { email: nok.email }), 409, "already_member");
  });

  it("R9: an owner who is not verified adds nobody, and learns nothing about an address", async () => {
    const stranger = await newcomer();
    const { id } = await newProject(stranger.client);
    const add = (email: string) => stranger.client.post(`/projects/${id}/members`, { email });
    const [nok, unknown] = [await signup("Nok"), uniqueEmail()];
    const answers = [await add(nok.email), await add(unknown), await add(stranger.email)];
    for (const res of answers) expectError(res, 403, "own_email_not_verified");
    expect(new Set(answers.map((res) => res.text)).size).toBe(1);
    expectError(await nok.client.get(`/projects/${id}`), 404);
    expect((await pool.query("select from member_attempts where user_id = $1", [stranger.user.id])).rowCount).toBe(0);

    ok(await confirm(stranger, tokenIn(mail.to(stranger.email)[0])), 200);
    ok(await add(nok.email), 201);
  });
});
