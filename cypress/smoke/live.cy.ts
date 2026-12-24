// A short look at the deployed app: python scripts/verify.py prod. It only reads, so the demo projects stay as they are.
import { button } from "../support/e2e.ts";

const blocked: string[] = [];

describe("the live app", () => {
  beforeEach(() => {
    blocked.length = 0;
    cy.on("window:before:load", (win) => {
      win.document.addEventListener("securitypolicyviolation", (e) => blocked.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
  });
  afterEach(() => {
    expect(blocked, "things the Content-Security-Policy refused").to.deep.equal([]);
  });

  it("pages are served with their security headers, unknown files and routes are not", () => {
    cy.request("/login").then(({ headers }) => {
      expect(headers["content-security-policy"]).to.contain("frame-ancestors 'none'").and.to.contain("script-src 'self';");
      expect(headers["x-content-type-options"]).to.equal("nosniff");
      expect(headers["strict-transport-security"]).to.match(/max-age=\d{8}/);
    });
    cy.request({ url: "/assets/no-such-file.js", failOnStatusCode: false }).its("status").should("equal", 404);
    cy.request({ url: "/api/no-such-route", failOnStatusCode: false }).then((res) => {
      expect(res.status).to.equal(404);
      expect(res.body.error.code).to.equal("not_found");
    });
  });

  it("the docs are there for people and for AI", () => {
    cy.request("/docs.md").then(({ body, headers }) => {
      expect(headers["content-type"]).to.match(/^text\/markdown/);
      expect(body).to.match(/^# testdesk docs/);
    });
    cy.request("/skill.md").its("body").should("match", /^---\nname: testdesk\n/);
    cy.request({ method: "POST", url: "/api/mcp", body: {}, failOnStatusCode: false }).its("status").should("eq", 401);
    cy.request("/llms.txt").its("headers.content-type").should("match", /^text\/plain/);
    cy.request("/openapi.yaml").its("body").should("match", /^openapi: 3\.1/);
    cy.visit("/docs");
    cy.contains("h1", "testdesk docs").should("be.visible");
    cy.request("/connect-ai.md").its("body").should("match", /^# Connect an AI assistant\n/);
    cy.visit("/docs/ai");
    cy.contains("h1", "Connect an AI assistant").should("be.visible");
  });

  it("a visitor logs in with a demo account, opens each page of a project, and logs out", () => {
    cy.visit("/login");
    button("Log in as Nok").click();
    cy.location("pathname").should("eq", "/projects");
    cy.getCookie("sid").should("include", { httpOnly: true, secure: true, sameSite: "lax" });
    cy.contains("main a", "Coffee pre-order").click();
    for (const page of ["Test cases", "Runs", "Bugs", "Members", "Dashboard"]) {
      cy.contains("nav a", page).click();
      cy.contains("main h1", page).should("be.visible");
    }
    cy.reload(); // a deep link is served by the app, not by a 404 page
    cy.contains("main h1", "Dashboard").should("be.visible");
    button("Log out").click();
    cy.location("pathname").should("eq", "/login");
  });
});
