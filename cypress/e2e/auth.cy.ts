// AC1 in the browser: sign up, log in, log out, and every state of the login screen (docs/pages.md).
import {
  PASSWORD, button, checkEveryWidth, expectAnnounced, expectFieldError, field, newProject, signup, uniqueEmail,
} from "../support/e2e.ts";
import { DEMO_PASSWORD, DEMO_USERS } from "../../shared/demo.ts";

const tab = (name: string) => cy.contains('button[role="tab"]', name);
const WRONG = "Email or password is wrong";

function fillLogin(email: string, password: string) {
  field("Email").clear().type(email);
  field("Password").clear().type(password, { log: false });
  button("Log in").click();
}

describe("login screen", () => {
  it("says what testdesk is, on both tabs", () => {
    cy.visit("/login");
    const line = "testdesk is a test case and bug tracker for small QA teams.";
    cy.contains("p", line).should("be.visible");
    tab("Sign up").click();
    cy.contains("p", line).should("be.visible");
  });

  it("a logged-out visitor is sent to /login from any app page", () => {
    cy.visit("/projects");
    cy.location("pathname").should("eq", "/login");
    cy.visit(`/projects/${crypto.randomUUID()}/members`);
    cy.location("pathname").should("eq", "/login");
  });

  it("signs up, lands on projects, logs out, and the app pages are closed again", () => {
    cy.visit("/login");
    tab("Sign up").click();
    field("Display name").type("Nok Tester");
    field("Email").type(uniqueEmail());
    field("Password").type(PASSWORD, { log: false });
    button("Sign up").click();
    cy.location("pathname").should("eq", "/projects");
    cy.contains("header", "Nok Tester").should("be.visible");

    button("Log out").click();
    cy.location("pathname").should("eq", "/login");
    cy.visit("/projects");
    cy.location("pathname").should("eq", "/login");
  });

  it("logs in with an existing account, and /login then goes straight to projects", () => {
    signup().then(({ email }) => {
      cy.clearCookies();
      cy.visit("/login");
      fillLogin(email, PASSWORD);
      cy.location("pathname").should("eq", "/projects");
      cy.visit("/login");
      cy.location("pathname").should("eq", "/projects");
    });
  });

  it("lets a visitor in with a demo account, one click each, and shows what to type for doing it by hand", () => {
    for (const { email, displayName } of DEMO_USERS) {
      cy.visit("/login");
      cy.contains("main", email).should("contain.text", DEMO_PASSWORD);
      button(`Log in as ${displayName.split(" ")[0]}`).click();
      cy.location("pathname").should("eq", "/projects");
      cy.contains("header", displayName).should("be.visible");
      cy.contains("main a", "Coffee pre-order").should("be.visible");
      cy.contains("main a", "ห้องสมุดออนไลน์").should("be.visible");
      button("Log out").click();
      cy.location("pathname").should("eq", "/login");
    }
  });

  it("a wrong password and an unknown email give the same message", () => {
    signup().then(({ email }) => {
      cy.clearCookies();
      cy.visit("/login");
      fillLogin(email, "not the password");
      expectAnnounced(WRONG);
      field("Email").should("have.value", email);

      cy.reload();
      fillLogin(uniqueEmail(), PASSWORD);
      expectAnnounced(WRONG);
      cy.location("pathname").should("eq", "/login");
    });
  });

  it("shows sign-up errors under the field they belong to", () => {
    signup().then(({ email }) => {
      cy.clearCookies();
      cy.visit("/login");
      tab("Sign up").click();
      field("Display name").type("Second");
      field("Email").type(email);
      field("Password").type("short", { log: false });
      button("Sign up").click();
      expectFieldError("Password", /10/);
      cy.location("pathname").should("eq", "/login");

      field("Password").clear().type(PASSWORD, { log: false });
      button("Sign up").click();
      expectFieldError("Email", /already exists/);
      field("Password").should("not.have.attr", "aria-invalid", "true");
    });
  });

  it("puts the cursor in the first field that needs fixing", () => {
    cy.visit("/login");
    button("Log in").click();
    field("Email").should("have.focus");
    field("Email").type("a@example.test");
    button("Log in").click();
    field("Password").should("have.focus");
  });

  it("disables the button while logging in, so a double click sends one request", () => {
    let calls = 0;
    cy.intercept("POST", "/api/auth/login", (req) => {
      calls += 1;
      req.reply({ delay: 800, statusCode: 401, body: { error: { code: "invalid_credentials", message: "x" } } });
    });
    cy.visit("/login");
    field("Email").type("a@example.test");
    field("Password").type(PASSWORD, { log: false });
    button("Log in").dblclick();
    button("Logging in").should("be.disabled");
    expectAnnounced(WRONG);
    button("Log in").should("be.enabled").then(() => expect(calls).to.equal(1));
  });

  it("says how long to wait when rate limited", () => {
    const limited = (seconds: number) => ({
      statusCode: 429, headers: { "Retry-After": String(seconds) }, body: { error: { code: "rate_limited", message: "x" } },
    });
    cy.visit("/login");
    cy.intercept("POST", "/api/auth/login", limited(60));
    fillLogin("a@example.test", PASSWORD);
    expectAnnounced("Too many tries, wait 1 minute");
    cy.intercept("POST", "/api/auth/login", limited(870));
    fillLogin("a@example.test", PASSWORD);
    expectAnnounced("Too many tries, wait 15 minutes");
  });

  it("stays usable when the server is down", () => {
    cy.visit("/login");
    cy.intercept("POST", "/api/auth/login", { statusCode: 503, body: { error: { code: "unavailable", message: "x" } } });
    fillLogin("a@example.test", PASSWORD);
    expectAnnounced(/try again/i);
    cy.intercept("POST", "/api/auth/login", { forceNetworkError: true });
    fillLogin("a@example.test", PASSWORD);
    expectAnnounced(/try again/i);
    button("Log in").should("be.enabled");
  });

  it("tabs work with the words under the form and with the arrow keys, and say which one is selected", () => {
    cy.visit("/login");
    cy.contains("p", "No account?").contains("button", "Sign up").click();
    tab("Sign up").should("have.attr", "aria-selected", "true").and("have.focus");
    cy.contains("p", "Have an account?").contains("button", "Log in").click();
    tab("Log in").should("have.attr", "aria-selected", "true").and("have.focus");
    cy.get('[role="tablist"]').should("exist");
    tab("Log in").should("have.attr", "aria-selected", "true").focus().type("{rightArrow}");
    tab("Sign up").should("have.attr", "aria-selected", "true").and("have.focus");
    field("Display name").should("be.visible");
    tab("Sign up").type("{leftArrow}");
    tab("Log in").should("have.attr", "aria-selected", "true").and("have.focus");
  });

  it("a session that ends while the app is open leads back to /login", () => {
    signup();
    newProject("Expired");
    cy.visit("/projects");
    cy.contains("a", "Expired").should("be.visible");
    cy.clearCookies();
    cy.contains("a", "Expired").click();
    cy.location("pathname").should("eq", "/login");
  });

  it("has no sideways scroll and no serious axe finding, on both tabs and with an error showing", () => {
    cy.visit("/login");
    field("Email").should("be.visible");
    checkEveryWidth();
    tab("Sign up").click();
    button("Sign up").click();
    expectFieldError("Email", /./);
    checkEveryWidth();
  });
});
