// The docs (docs/pages.md, Screen: docs): one Markdown file, read by people at /docs and by AI at /docs.md.
import { button, checkEveryWidth, expectAnnounced, expectNoSidewaysScroll, signup } from "../support/e2e.ts";

describe("docs", () => {
  it("are read without an account, from the login page, also when the API is down", () => {
    cy.visit("/login");
    cy.contains("a", "Read the docs").should("be.visible"); // else the cut hits the question who is logged in
    cy.intercept("/api/**", { forceNetworkError: true });
    cy.contains("a", "Read the docs").click();
    cy.location("pathname").should("eq", "/docs");
    cy.contains("h1", "testdesk docs").should("be.visible");
    cy.title().should("eq", "Docs | testdesk");
    cy.contains("nav a", "Runs").click();
    cy.location("hash").should("eq", "#runs");
    cy.reload();
    cy.contains("h2", "Runs").should(([h2]) => { // the address leads to the heading again
      const { top } = h2!.getBoundingClientRect();
      expect(top).to.be.within(-5, 200);
    });
  });

  it("copy as Markdown gives exactly what an AI reads at /docs.md", () => {
    cy.request("/docs.md").then((res) => {
      expect(res.headers["content-type"]).to.match(/^text\/markdown/);
      expect(res.body).to.match(/^# testdesk docs\n/);
      cy.visit("/docs");
      cy.window().then((win) => { cy.stub(win.navigator.clipboard, "writeText").as("copied").resolves(); });
      button("Copy as Markdown").click();
      cy.get("@copied").should("have.been.calledOnceWithExactly", res.body);
      expectAnnounced(/copied/i);
    });
  });

  it("says what to do when the browser refuses to copy", () => {
    cy.visit("/docs");
    cy.window().then((win) => { cy.stub(win.navigator.clipboard, "writeText").rejects(new Error("denied")); });
    button("Copy as Markdown").click();
    expectAnnounced(/could not copy/i);
    cy.contains("a", "Open Markdown").should("have.attr", "href", "/docs.md");
  });

  it("llms.txt leads an AI to files that are there", () => {
    cy.request("/llms.txt").then(({ body, headers }) => {
      expect(headers["content-type"]).to.match(/^text\/plain/);
      const paths = [...String(body).matchAll(/\(https:\/\/testdesk-five\.vercel\.app(\/[^)]+)\)/g)].map((m) => m[1]!);
      expect(paths).to.deep.equal(["/docs.md", "/skill.md", "/openapi.yaml"]);
      for (const path of paths) cy.request(path).its("body").should("not.contain", "<!doctype html>");
    });
  });

  it("has every heading in its contents, fits every width and has no serious axe finding", () => {
    cy.visit("/docs");
    cy.get("article h2").should("have.length.at.least", 8).each(([h2]) => {
      cy.get(`nav a[href="#${h2!.id}"]`).should("have.text", h2!.textContent);
    });
    checkEveryWidth();
    cy.viewport(320, 640);
    expectNoSidewaysScroll();
  });

  it("the top bar of the app has a link, at 320 px too", () => {
    signup();
    cy.visit("/projects");
    cy.viewport(320, 640);
    expectNoSidewaysScroll();
    cy.contains("header a", "Docs").click();
    cy.contains("a", "Open the app").click();
    cy.contains("h1", "Projects").should("be.visible");
  });
});
