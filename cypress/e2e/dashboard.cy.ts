// Dashboard: pass rate of the latest runs, bugs not fixed yet by severity, recent activity (docs/pages.md, Screen: dashboard).
import { api, button, checkEveryWidth, field, login, newProject, signup, uniqueEmail, PASSWORD, type S } from "../support/e2e.ts";

const unavailable = { statusCode: 503, body: { error: { code: "unavailable", message: "x" } } };
const run = (name: string) => cy.contains('main ol[aria-label="Latest runs"] > li', name);
const activity = () => cy.get('main ol[aria-label="Recent activity"] > li');

function newCase(projectId: string, title = "Pay with a saved card") {
  return api<S["TestCase"]>("POST", `/projects/${projectId}/cases`, {
    title, expectedResult: "Paid once", priority: "high", steps: [{ action: "Press Pay", expected: "The receipt opens" }],
  });
}

/** A run of `results.length` cases with these results, in order. */
function newRun(projectId: string, name: string, results: S["Result"][]) {
  const ids: string[] = [];
  results.forEach((_, i) => newCase(projectId, `Case ${i + 1}`).then((tc) => { ids.push(tc.id); }));
  return cy.then(() => api<S["RunDetail"]>("POST", `/projects/${projectId}/runs`, { name, type: "smoke", caseIds: ids })).then((made) => {
    results.forEach((result, i) => {
      if (result !== "untested") api("PATCH", `/projects/${projectId}/runs/${made.id}/cases/${made.cases[i]!.id}`, { result, version: 0 });
    });
    return cy.wrap(made, { log: false });
  });
}

function newBug(projectId: string, title: string, severity: S["Severity"], moves: S["BugStatus"][] = []) {
  cy.request<S["Bug"]>({
    method: "POST",
    url: `/api/projects/${projectId}/bugs`,
    headers: { Origin: Cypress.config("baseUrl") ?? "", "Idempotency-Key": crypto.randomUUID() },
    body: { title, severity, stepsToReproduce: "Open the cart", expected: "It opens", actual: "It does not" },
  }).then(({ body }) => {
    for (const to of moves) api("POST", `/projects/${projectId}/bugs/${body.id}/transition`, { to });
  });
}

describe("dashboard", () => {
  it("is what a project opens with, and an empty one leads to the first test case", () => {
    signup("Nok");
    newProject("Checkout").then((project) => {
      cy.visit("/projects");
      cy.contains("main a", "Checkout").click();
      cy.location("pathname").should("eq", `/projects/${project.id}`);
      cy.get("main h1").should("have.text", "Dashboard");
      cy.contains("main a", "Write your first test case").should("be.visible");
      cy.contains("main", /not fixed yet|recent activity/i).should("not.exist"); // four zeros say nothing yet
      cy.contains("main a", "Write your first test case").click();
      cy.location("pathname").should("eq", `/projects/${project.id}/cases/new`);
    });
  });

  it("with cases but no run yet, it leads to the first run", () => {
    signup("Nok");
    newProject().then((project) => {
      newCase(project.id);
      cy.visit(`/projects/${project.id}`);
      cy.contains("main a", "Start your first run").should("have.attr", "href", `/projects/${project.id}/runs/new`);
      cy.contains("Write your first test case").should("not.exist");
    });
  });

  it("shows the latest runs, newest first, with the rate, the counts in words and a bar as long as the rate", () => {
    signup("Nok");
    newProject().then((project) => {
      newRun(project.id, "Sprint 11", ["pass", "fail", "pass", "pass", "skipped"]);
      newRun(project.id, "Sprint 12", ["untested", "skipped"]).then((latest) => {
        cy.visit(`/projects/${project.id}`);
        cy.get('main ol[aria-label="Latest runs"] > li').should("have.length", 2).first().should("contain.text", "Sprint 12");
        run("Sprint 11").should("contain.text", "75%").and("contain.text", "3 passed").and("contain.text", "1 failed")
          .and("contain.text", "1 skipped").and("not.contain.text", "0 blocked");
        run("Sprint 11").find("[data-bar]").should(($bar) => {
          const track = $bar.parent()[0]!.getBoundingClientRect().width;
          expect($bar[0]!.getBoundingClientRect().width / track).to.be.closeTo(0.75, 0.01);
        });
        run("Sprint 12").should("contain.text", "no results").and("not.contain.text", "%").find("[data-bar]").should("not.exist");
        cy.contains("main a", "Sprint 12").click();
        cy.location("pathname").should("eq", `/projects/${project.id}/runs/${latest.id}`);
      });
    });
  });

  it("counts the bugs not fixed yet, worst first, and each number opens a list of just as many", () => {
    signup("Nok");
    newProject().then((project) => {
      newBug(project.id, "Paid twice", "blocker");
      newBug(project.id, "Wrong total", "blocker", ["in_progress"]);
      newBug(project.id, "Already fixed", "blocker", ["in_progress", "fixed"]);
      newBug(project.id, "Typo", "minor");
      cy.visit(`/projects/${project.id}`);
      cy.get('main [aria-label="Bugs not fixed yet"] a').should(($a) => {
        expect([...$a].map((a) => a.textContent.replace(/\s+/g, " ").trim())).to.deep.equal(["2 blocker", "0 critical", "0 major", "1 minor"]);
      });
      cy.contains('main [aria-label="Bugs not fixed yet"] a', "blocker").click();
      cy.location("search").should("contain", "status=not_fixed").and("contain", "severity=blocker");
      cy.get("main tbody tr").should("have.length", 2);
      field("Status").find("option:selected").should("have.text", "not fixed yet");
    });
  });

  // Cypress scrolls to what it looks for, so the place on the screen is measured before anything else.
  it("answers both questions without scrolling on a laptop: what is broken, and how did the last run go", () => {
    signup("Nok");
    newProject().then((project) => {
      for (const n of [1, 2, 3, 4, 5]) newRun(project.id, `Sprint ${n}`, ["pass", "fail"]);
      newBug(project.id, "Paid twice", "blocker");
      cy.viewport(1280, 720);
      cy.visit(`/projects/${project.id}`);
      cy.get('main [aria-label="Bugs not fixed yet"] a, main ol[aria-label="Latest runs"] > li:first-child').should(($el) => {
        expect($el).to.have.length(5);
        for (const el of $el) expect(el.getBoundingClientRect().bottom, el.textContent).to.be.lessThan(720);
      });
    });
  });

  it("says who did what and when, as a sentence, newest first", () => {
    signup("Nok");
    newProject().then((project) => {
      newRun(project.id, "Sprint 12", ["fail"]).then((made) => {
        newBug(project.id, "Paid twice", "major", ["in_progress"]);
        api("POST", `/projects/${project.id}/runs/${made.id}/close`);
      });
      cy.visit(`/projects/${project.id}`);
      activity().should(($li) => {
        const lines = [...$li].map((li) => li.textContent.replace(/\s+/g, " ").trim());
        expect(lines).to.have.length(4);
        expect(lines[0]).to.match(/^Nok closed Sprint 12/);
        expect(lines[1]).to.match(/^Nok moved BUG-1 to in progress/);
        expect(lines[2]).to.match(/^Nok reported BUG-1 "Paid twice"/);
        expect(lines[3]).to.match(/^Nok set TC-1 to failed in Sprint 12/);
      });
      activity().first().find("time").should("have.attr", "datetime").and("match", /^\d{4}-\d\d-\d\dT/);
    });
  });

  it("shows an error with Retry when it cannot load", () => {
    signup("Nok");
    newProject().then((project) => {
      newRun(project.id, "Sprint 12", ["pass"]);
      let calls = 0;
      cy.intercept("GET", `/api/projects/${project.id}/dashboard`, (req) => {
        calls += 1;
        if (calls === 1) req.reply(unavailable);
        else req.continue();
      });
      cy.visit(`/projects/${project.id}`);
      button("Retry").click();
      run("Sprint 12").should("contain.text", "100%");
    });
  });

  // The same page stays on screen when the project changes, so a late answer could land on the wrong project.
  it("a slow answer for one project never shows on another", () => {
    signup("Nok");
    newProject("Slow").then((slow) => {
      newRun(slow.id, "Run of Slow", ["pass"]);
      newProject("Quick").then((quick) => {
        newRun(quick.id, "Run of Quick", ["fail"]);
        cy.intercept("GET", `/api/projects/${slow.id}/dashboard`, (req) => { req.on("response", (res) => { res.setDelay(1500); }); }).as("late");
        cy.visit(`/projects/${slow.id}`);
        cy.get("#project-switcher").select("Quick");
        run("Run of Quick").should("be.visible");
        cy.wait("@late");
        run("Run of Quick").should("be.visible");
        cy.contains("Run of Slow").should("not.exist");
      });
    });
  });

  it("a project of somebody else is not found, the same as one that does not exist", () => {
    const owner = uniqueEmail();
    api("POST", "/auth/signup", { email: owner, password: PASSWORD, displayName: "Owner" });
    newProject("Private").then((project) => {
      signup("Stranger");
      cy.visit(`/projects/${project.id}`);
      cy.contains("main", /not found/i).should("be.visible");
      cy.contains("Private").should("not.exist");
      login(owner);
      cy.visit(`/projects/${project.id}`);
      cy.get("main h1").should("have.text", "Dashboard");
    });
  });

  it("has no sideways scroll and no serious axe finding: empty, and full with long names", () => {
    signup("Nok");
    newProject().then((project) => {
      cy.visit(`/projects/${project.id}`);
      cy.contains("Write your first test case").should("be.visible");
      checkEveryWidth();
      newRun(project.id, "Unbroken".repeat(20), ["pass", "fail"]);
      newBug(project.id, "ก".repeat(200), "blocker");
      cy.visit(`/projects/${project.id}`);
      run("Unbroken").should("be.visible");
      checkEveryWidth();
    });
  });
});
