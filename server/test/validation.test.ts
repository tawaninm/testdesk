// A08 Software or Data Integrity Failures (docs/test-plan.md): request bodies are checked against the
// OpenAPI schemas (additionalProperties: false), and JSON bodies over 100 KB are refused.
// Uses the public auth routes, so the checks run before any session exists. "PATCH bug with status"
// is in bugs.test.ts; "pageSize over 100" is in cases.test.ts.
import request from "supertest";
import { describe, expect, it } from "vitest";
import { anon, app, expectError, ORIGIN, PASSWORD, uniqueEmail } from "./helpers.ts";

const signupBody = () => ({ email: uniqueEmail(), password: PASSWORD, displayName: "Ploy" });

describe("request validation", () => {
  it("a field the schema does not have is refused (role at signup)", async () => {
    const err = expectError(await anon.post("/auth/signup", { ...signupBody(), role: "owner" }), 400, "validation_failed");
    expect(Object.keys(err.fields ?? {})).toContain("role");
  });

  it("a missing required field is named in fields", async () => {
    const body: Partial<ReturnType<typeof signupBody>> = signupBody();
    delete body.password;
    const err = expectError(await anon.post("/auth/signup", body), 400, "validation_failed");
    expect(Object.keys(err.fields ?? {})).toContain("password");
  });

  it.each([
    ["password", "123456789"], // minLength 10 (A07)
    ["password", "x".repeat(129)],
    ["email", "not-an-email"],
    ["email", 42],
    ["displayName", ""],
    ["displayName", "x".repeat(81)],
  ])("signup with a bad %s (%s) is refused", async (field, value) => {
    const err = expectError(await anon.post("/auth/signup", { ...signupBody(), [field]: value }), 400, "validation_failed");
    expect(Object.keys(err.fields ?? {})).toContain(field);
  });

  it("login is checked against its own schema", async () => {
    const err = expectError(await anon.post("/auth/login", { email: uniqueEmail(), password: "x", remember: true }), 400, "validation_failed");
    expect(Object.keys(err.fields ?? {})).toContain("remember");
  });

  it("a body that is not a JSON object is refused", async () => {
    expectError(await anon.post("/auth/signup", [signupBody()]), 400, "validation_failed");
  });

  it("malformed JSON gets 400 with the JSON error shape", async () => {
    const res = await request(app).post("/api/auth/signup").set("Origin", ORIGIN).set("Content-Type", "application/json").send('{"email":');
    expectError(res, 400);
  });

  it("a JSON body over 100 KB gets 413 with the JSON error shape", async () => {
    expectError(await anon.post("/auth/signup", { ...signupBody(), displayName: "x".repeat(101 * 1024) }), 413);
  });

  it("a body just under 100 KB is read and then checked by the schema", async () => {
    const err = expectError(await anon.post("/auth/signup", { ...signupBody(), displayName: "x".repeat(99 * 1024) }), 400, "validation_failed");
    expect(Object.keys(err.fields ?? {})).toContain("displayName");
  });

  it("a valid body passes validation and reaches the route", async () => {
    const res = await anon.post("/auth/signup", signupBody());
    expect(res.status).not.toBe(400);
    expect(res.status).not.toBe(413);
  });
});
