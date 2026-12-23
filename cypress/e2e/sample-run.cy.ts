// The sample run on /login: a visitor tries the result keys before having an account (docs/pages.md, Screen: login).
import { button, checkEveryWidth, expectAnnounced, field, resultButton } from "../support/e2e.ts";

const demo = () => cy.get('section[aria-label="Sample run"]');
const cell = (n: number) => demo().find("ol button").eq(n - 1);
const press = (key: string) => cy.focused().type(key);

describe("sample run on the login page", () => {
  beforeEach(() => {
    cy.intercept("/api/**", cy.spy().as("api"));
    cy.visit("/login");
    cy.get("@api").should("have.been.calledTwice"); // on load: who is logged in, and which providers there are
  });

  it("a result fills its cell, says so, and moves on to the next case without calling the API", () => {
    demo().find("ol button").should("have.length", 6);
    demo().should("contain.text", "6 left");
    cell(1).should("have.attr", "aria-current", "true").and("have.attr", "aria-label").and("match", /untested/i);
    resultButton("Pass").click();
    cell(1).should("not.have.attr", "aria-current");
    cell(1).should("have.attr", "aria-label").and("match", /passed/i);
    cell(2).should("have.attr", "aria-current", "true");
    expectAnnounced(/TC-1 passed. 5 left/i);
    cy.get("@api").should("have.been.calledTwice");
  });

  it("works from the keyboard: P F B S set a result, arrows move, U takes it back", () => {
    cell(1).focus();
    press("p");
    cell(2).should("have.focus");
    press("f");
    press("b");
    press("s");
    for (const [n, label] of [[1, /passed/i], [2, /failed/i], [3, /blocked/i], [4, /skipped/i]] as const) {
      cell(n).should("have.attr", "aria-label").and("match", label);
    }
    press("{leftArrow}");
    cell(4).should("have.focus").and("have.attr", "aria-current", "true");
    press("u");
    cell(4).should("have.attr", "aria-label").and("match", /untested/i);
    expectAnnounced(/TC-4 is untested again/i);
  });

  it("the strip is one Tab stop, and the keys do nothing outside the sample run", () => {
    demo().find('ol button[tabindex="0"]').should("have.length", 1);
    field("Email").type("pfbs@example.test").should("have.value", "pfbs@example.test");
    demo().should("contain.text", "6 left");
  });

  it("ends with a pass rate that leaves out skipped cases, and can start again", () => {
    for (const result of ["Pass", "Pass", "Pass", "Fail", "Blocked", "Skip"]) resultButton(result).click();
    // 3 passed of the 5 that ran; blocked counts as run, as in the API (Dashboard passRate)
    demo().should("contain.text", "60% passed").and("contain.text", "3 of 5");
    cy.focused().should("contain.text", "60% passed");
    button("Start again").click();
    demo().should("contain.text", "6 left");
    cell(1).should("have.attr", "aria-current", "true").and("have.focus");
  });

  it("has no pass rate when every case was skipped", () => {
    for (let i = 0; i < 6; i++) resultButton("Skip").click();
    demo().should("contain.text", "Nothing was run").and("not.contain.text", "%");
  });

  it("has no sideways scroll and no serious axe finding, half way and finished", () => {
    for (const result of ["Pass", "Fail", "Blocked"]) resultButton(result).click();
    checkEveryWidth();
    for (let i = 0; i < 3; i++) resultButton("Skip").click();
    demo().should("contain.text", "% passed");
    checkEveryWidth();
  });
});
