// The adapter for Resend, alone, against a server on this machine that answers what Resend answers.
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createResendMailer, reachesEverybody } from "./resendMailer.ts";

let answer: { status: number; body: object } | "never";
let asked: { authorization: string | undefined; body: unknown }[];
beforeEach(() => { answer = { status: 200, body: { id: "49a3999c" } }; asked = []; });

const server = express()
  .use(express.json())
  .post("/emails", (req, res) => {
    asked.push({ authorization: req.headers.authorization, body: req.body });
    if (answer !== "never") res.status(answer.status).json(answer.body);
  })
  .listen(0, "127.0.0.1");
await once(server, "listening");
afterAll(() => { server.close(); server.closeAllConnections(); });

const apiKey = "re_a-key-for-this-test";
const from = "testdesk <onboarding@resend.dev>";
const mail = { to: "nok@example.test", subject: "Verify your email", text: "Open the link", html: "<p>Open the link</p>" };
const send = () => createResendMailer({ apiKey, from, endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/emails` }).send(mail);
const failure = () => send().then(() => { throw new Error("expected a rejection, got an answer"); }, (err: Error) => err);

describe("the sender", () => {
  // Resend delivers mails from its own test domain only to the owner of the account
  it.each(["testdesk <onboarding@resend.dev>", "onboarding@resend.dev", "testdesk <Onboarding@RESEND.dev> ", "a@mail.resend.dev"])(
    "%s reaches only ourselves", (address) => { expect(reachesEverybody(address)).toBe(false); });
  it.each(["testdesk <noreply@example.test>", "noreply@example.test", "resend.dev <noreply@example.test>", "noreply@notresend.dev"])(
    "%s reaches everybody", (address) => { expect(reachesEverybody(address)).toBe(true); });
});

describe("a mail through Resend", () => {
  it("is one request with the key, the sender and the mail", async () => {
    await send();
    expect(asked).toEqual([{ authorization: `Bearer ${apiKey}`, body: { from, ...mail } }]);
  });

  // For an address it does not deliver to, Resend answers 403 and names the address of the account's owner
  it.each([403, 429, 500])("that is answered with %s rejects, is not sent again, and the error names nobody", async (status) => {
    answer = { status, body: { statusCode: status, message: "You can only send testing emails to your own email address (owner@example.test)." } };
    const err = await failure();
    expect(err.message).toContain(String(status));
    expect(`${err.message} ${err.stack}`).not.toMatch(/owner@|nok@|re_a-key/);
    expect(asked).toHaveLength(1);
  });

  it("that is never answered rejects after 5 seconds", { timeout: 15_000 }, async () => {
    answer = "never";
    const started = Date.now();
    await failure();
    expect(Date.now() - started).toBeGreaterThan(4_000);
    expect(Date.now() - started).toBeLessThan(7_000);
  });
});
