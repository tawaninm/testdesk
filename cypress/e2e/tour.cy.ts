// The tour of the first visit (docs/pages.md, Tour): the page goes dark, one spot at a time is lit and explained.
import {
  api, button, checkEveryWidth, expectNoSidewaysScroll, field, newProject, signup, withRun, type S,
} from "../support/e2e.ts";

const tour = () => cy.get("dialog[open]");
const noTour = () => cy.get("dialog[open]").should("not.exist");
const title = (text: string) => tour().find("h2").should("have.text", text);
const next = () => button("Next").click();

/** The lit spot covers the target, and the words stand beside it, both on screen. */
function lit(selector: string): void {
  cy.get("[data-tour-spot]").should(([spot]) => {
    const { innerWidth, innerHeight } = spot!.ownerDocument.defaultView!;
    const s = spot!.getBoundingClientRect();
    const t = spot!.ownerDocument.querySelector(selector)!.getBoundingClientRect();
    const c = spot!.ownerDocument.querySelector("[data-tour-card]")!.getBoundingClientRect();
    expect(s.left <= Math.max(0, t.left) + 1 && s.right >= Math.min(innerWidth, t.right) - 1, "spot as wide as the target").to.equal(true);
    expect(s.top <= t.top + 1 && s.top >= t.top - 24, "spot starts at the target").to.equal(true);
    expect(c.top >= 0 && c.left >= 0 && c.bottom <= innerHeight + 1 && c.right <= innerWidth + 1, "card on screen").to.equal(true);
    expect(c.bottom <= t.top || c.top >= t.bottom || c.right <= t.left || c.left >= t.right, "card does not cover the target").to.equal(true);
  });
}

describe("the tour", () => {
  it("explains the projects page on the first visit, step by step, and never again after Done", () => {
    signup();
    newProject().then(() => {
      cy.visit("/projects");
      title("Every project is a line of its own");
      lit("main table");
      tour().should("contain.text", "1 of 2");
      button("Next").should("have.focus");
      cy.contains("dialog[open] button", "Back").should("not.exist");
      next();
      title("Start with a project");
      lit("main .page-header-actions button");
      button("Back").click();
      title("Every project is a line of its own");
      button("Next").should("have.focus"); // Back is gone on the first step
      next();
      button("Done").should("have.focus").click();
      noTour();
      cy.reload();
      cy.contains("main a", "Checkout").should("be.visible");
      noTour();
    });
  });

  it("leaves out a step whose spot is not there: without a project only the button is shown", () => {
    signup();
    cy.visit("/projects");
    title("Start with a project");
    tour().should("not.contain.text", " of ");
    button("Done").click();
    noTour();
    button("New project").click(); // the page works again
    tour().should("contain.text", "New project");
  });

  it("walks along the line of a project: cases, runs, bugs, dashboard", () => {
    signup();
    newProject().then((project) => {
      cy.visit(`/projects/${project.id}`);
      for (const [text, link] of [
        ["First, write test cases", "Test cases"], ["Then start a run", "Runs"], ["A failed case becomes a bug", "Bugs"], ["See where things stand", "Dashboard"],
      ] as const) {
        title(text);
        cy.contains("nav a", link).invoke("attr", "href").then((href) => { lit(`nav a[href="${String(href)}"]`); });
        cy.get("dialog[open] .btn-primary").click();
      }
      noTour();
    });
  });

  it("shows how a run works; the keys of the run stay quiet until it is over", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      title("Every stop is a case");
      cy.get("body").type("p");
      next();
      title("Follow the steps");
      lit("main .step-list > li");
      next();
      title("Give the case a result");
      lit('[role="group"][aria-label="Result"]');
      button("Done").click();
      noTour();
      api<S["RunDetail"]>("GET", `/projects/${project.id}/runs/${run.id}`).then((r) => { expect(r.cases[0]!.result).to.equal("untested"); });
      cy.get("body").type("p");
      cy.contains("main h2", "Two").should("be.visible");
    });
  });

  it("Skip and Escape end it for every page, and the Tour button brings it back", () => {
    signup();
    newProject().then((project) => {
      cy.visit("/projects");
      button("Skip tour").click();
      noTour();
      cy.visit(`/projects/${project.id}`);
      cy.contains("h1", "Dashboard").should("be.visible");
      cy.contains("main a", "Write your first test case").should("be.visible");
      noTour();
      button("Tour").click();
      title("First, write test cases");
      cy.get("dialog[open]").trigger("cancel");
      noTour();
      button("Tour").should("have.focus");
    });
  });

  it("does not interrupt somebody who came to a form, and does not survive the Back button", () => {
    signup();
    newProject().then((project) => {
      cy.visit(`/projects/${project.id}/cases/new`);
      field("Title").should("be.visible");
      noTour();
      cy.visit("/projects");
      title("Every project is a line of its own");
      button("Skip tour").click();
      cy.contains("main a", "Checkout").click();
      cy.contains("h1", "Dashboard").should("be.visible");
      button("Tour").click();
      title("First, write test cases");
      cy.go("back");
      cy.contains("h1", "Projects").should("be.visible");
      noTour();
    });
  });

  it("fits at every width, with the spot following the page", () => {
    withRun(["One", "Two", "Three"], (_run, url) => {
      cy.visit(url);
      title("Every stop is a case");
      checkEveryWidth();
      for (const [width, height] of [[320, 568], [375, 667], [768, 1024], [1280, 720]] as const) {
        cy.viewport(width, height);
        expectNoSidewaysScroll();
        next();
        lit("main .step-list > li");
        next();
        lit('[role="group"][aria-label="Result"]');
        button("Back").click();
        button("Back").click();
        title("Every stop is a case");
      }
    });
  });
});
