// Findings of the last code review of the web app. Each one was a failing test here before it was fixed.
import {
  api, button, expectAnnounced, field, newCases, newProject, resultButton, signup, withRun, PASSWORD, type S,
} from "../support/e2e.ts";

const dialog = () => cy.get("dialog[open]");
const stopIs = (n: number, label: RegExp) =>
  cy.get('main ol[aria-label="Cases in this run"] button').eq(n - 1).should("have.attr", "aria-label").and("match", label);
const current = (title: string) => cy.contains("main h2", title).should("be.visible");
const caseUrl = (project: S["Project"], run: S["RunDetail"], n: number) =>
  `/projects/${project.id}/runs/${run.id}/cases/${run.cases[n - 1]!.id}`;
const savedNote = (project: S["Project"], run: S["RunDetail"], n: number) =>
  api<S["RunDetail"]>("GET", `/projects/${project.id}/runs/${run.id}`).then((r) => r.cases[n - 1]!.note);
const newBug = (projectId: string, title: string) =>
  cy.request<S["Bug"]>({
    method: "POST",
    url: `/api/projects/${projectId}/bugs`,
    headers: { Origin: Cypress.config("baseUrl") ?? "", "Idempotency-Key": crypto.randomUUID() },
    body: { title, stepsToReproduce: "Open it", expected: "Text", actual: "Nothing", severity: "major" },
  }).its("body");
const unavailable = (delay = 0) => ({ delay, statusCode: 503, body: { error: { code: "unavailable", message: "x" } } });

describe("notes of a run", () => {
  it("Undo takes the result back, not a note that was saved after it", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      resultButton("Fail").click();
      stopIs(1, /failed/i);
      field("Note").type("the total is wrong");
      button("Save note").click();
      expectAnnounced("Note saved");
      button("Undo").click();
      stopIs(1, /untested/i);
      expectAnnounced(/One is untested again/);
      field("Note").should("have.value", "the total is wrong");
      savedNote(project, run, 1).should("eq", "the total is wrong");
    });
  });

  it("a result given again after a conflict keeps the colleague's note when nothing was typed", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      current("One");
      api("PATCH", caseUrl(project, run, 1), { result: "blocked", note: "db down", version: 0 });
      resultButton("Pass").click();
      expectAnnounced(/One was not saved/);
      field("Note").should("have.value", "db down");
      resultButton("Pass").click();
      current("Two");
      stopIs(1, /passed/i);
      savedNote(project, run, 1).should("eq", "db down");
    });
  });

  it("a late failure does not move the page while a note is being typed", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      current("One");
      cy.intercept("PATCH", `/api${caseUrl(project, run, 1)}`, unavailable(1500)).as("late");
      resultButton("Pass").click();
      current("Two");
      field("Note").type("first half");
      cy.wait("@late");
      expectAnnounced(/Could not save One/);
      current("Two");
      cy.focused().type(", second half");
      field("Note").should("have.value", "first half, second half");
    });
  });

  it("a late failure does not cancel leaving the page", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      current("One");
      cy.get("body").type("{rightarrow}");
      current("Two");
      field("Note").type("half a note");
      cy.get('main ol[aria-label="Cases in this run"] button').first().click();
      current("One");
      cy.intercept("PATCH", `/api${caseUrl(project, run, 1)}`, unavailable(1500)).as("late");
      resultButton("Pass").click();
      current("Two");
      cy.contains("nav a", "Bugs").click();
      dialog().should("contain.text", "unsaved note");
      cy.wait("@late");
      expectAnnounced(/Could not save One/);
      dialog().within(() => button("Discard").click());
      cy.location("pathname").should("eq", `/projects/${project.id}/bugs`);
    });
  });
});

describe("results of a run", () => {
  it("the line on the sign says that a result was not saved because the run was closed", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      current("One");
      api("POST", `/projects/${project.id}/runs/${run.id}/close`);
      resultButton("Pass").click();
      cy.contains("main", "This run is closed").should("be.visible");
      expectAnnounced(/closed.*One was not saved/i);
      cy.contains("One passed").should("not.exist");
    });
  });

  it("a finished open run starts at its pass rate, also after a reload", () => {
    withRun(["One", "Two"], (run, url, project) => {
      api("PATCH", caseUrl(project, run, 1), { result: "pass", version: 0 });
      api("PATCH", caseUrl(project, run, 2), { result: "fail", version: 0 });
      cy.visit(url);
      cy.contains("main h2", "50% passed").should("be.visible");
      cy.reload();
      cy.contains("main h2", "50% passed").should("be.visible");
    });
  });

  it("the keys work with a Thai keyboard layout", () => {
    withRun(["One", "Two"], (_run, url) => {
      cy.visit(url);
      current("One");
      cy.get("body").trigger("keydown", { key: "ย", code: "KeyP" });
      current("Two");
      stopIs(1, /passed/i);
      cy.get("body").trigger("keydown", { key: "ี", code: "KeyU" });
      stopIs(1, /untested/i);
    });
  });
});

describe("accounts and connections", () => {
  it("a slow project list of the last user does not show up for the next one", () => {
    signup("Mint").then((mint) => {
      signup("Nok");
      newProject("Secret of Nok");
      newProject("Shared").then((shared) => {
        api("POST", `/projects/${shared.id}/members`, { email: mint.email });
        let calls = 0;
        cy.intercept("GET", "/api/projects", (req) => {
          calls += 1;
          if (calls > 1) return;
          req.alias = "late";
          req.on("response", (res) => { res.setDelay(3000); });
        });
        cy.visit(`/projects/${shared.id}/cases`);
        button("Log out").click();
        cy.location("pathname").should("eq", "/login");
        cy.wait("@late"); // the answer for Nok comes in on the login page
        cy.go("back");
        cy.location("search").should("contain", "next=");
        field("Email").type(mint.email);
        field("Password").type(PASSWORD, { log: false });
        button("Log in").click();
        cy.location("pathname").should("eq", `/projects/${shared.id}/cases`);
        cy.get("header select option").should("contain.text", "Shared").and("not.contain.text", "Secret of Nok");
      });
    });
  });

  it("a server that does not answer at the start is not a log-out", () => {
    signup();
    newProject("Checkout").then((project) => {
      let down = true;
      cy.intercept("GET", "/api/auth/me", (req) => {
        if (down) req.reply(unavailable());
      });
      cy.visit(`/projects/${project.id}/cases`);
      cy.contains("h1", "testdesk does not answer").should("be.visible");
      cy.location("pathname").should("eq", `/projects/${project.id}/cases`).then(() => { down = false; });
      button("Retry").click();
      cy.contains("main h1", "Test cases").should("be.visible");
    });
  });

  it("one failed first answer goes unnoticed", () => {
    signup();
    let calls = 0;
    cy.intercept("GET", "/api/auth/me", (req) => {
      calls += 1;
      if (calls === 1) req.reply(unavailable());
    });
    cy.visit("/projects");
    cy.contains("main h1", "Projects").should("be.visible");
  });
});

describe("choosing cases for a run", () => {
  it("Show more never lists a case twice, and the run starts", () => {
    signup();
    newProject().then((project) => {
      newCases(project, ["First", "Second", "Third"], () => {
        api<{ items: S["TestCase"][] }>("GET", `/projects/${project.id}/cases`).then(({ items }) => {
          // Somebody adds a case between the two answers, so page 2 starts with the last case of page 1
          cy.intercept("GET", `/api/projects/${project.id}/cases?*`, (req) => {
            const page = Number(req.query.page ?? 1);
            req.reply({ items: page === 1 ? items.slice(0, 2) : items.slice(1), page, pageSize: 2, total: 4 });
          });
          cy.visit(`/projects/${project.id}/runs/new`);
          cy.get('ul[aria-label="Cases to add"] li').should("have.length", 2);
          button("Show more").click();
          cy.get('ul[aria-label="Cases to add"] li').should("have.length", 3);
          cy.contains("button", "Show more").should("not.exist");
          button("Add all 3").click();
          field("Name").type("Everything");
          button("Start run").click();
          cy.contains("main h1", "Everything").should("be.visible");
        });
      });
    });
  });

  it("after a failed search the old list does not pass for the new one", () => {
    signup();
    newProject().then((project) => {
      newCases(project, ["First", "Second"], () => {
        cy.intercept("GET", `/api/projects/${project.id}/cases?*`, (req) => {
          if (req.query.q) req.reply(unavailable());
        });
        cy.visit(`/projects/${project.id}/runs/new`);
        button("Add all 2").should("be.visible");
        field("Add cases").type("refund");
        cy.contains("Could not load cases").should("be.visible");
        cy.get('ul[aria-label="Cases to add"]').should("not.exist");
        cy.contains("button", "Add all").should("not.exist");
      });
    });
  });

  it("a search that met the end of the session can be repeated after logging in again", () => {
    signup();
    newProject().then((project) => {
      newCases(project, ["First", "Second"], () => {
        cy.visit(`/projects/${project.id}/runs/new`);
        button("Add all 2").should("be.visible");
        field("Name").type("Sprint 12");
        cy.clearCookies();
        field("Add cases").type("sec");
        dialog().should("contain.text", "Your session ended").within(() => {
          field("Password").type(PASSWORD, { log: false });
          button("Log in").click();
        });
        cy.get("dialog[open]").should("not.exist");
        button("Retry").click();
        cy.get('ul[aria-label="Cases to add"] li').should("have.length", 1).and("contain.text", "Second");
      });
    });
  });
});

describe("bugs", () => {
  it("a report whose result was corrected meanwhile can still be filed, without the link", () => {
    withRun(["One"], (run, _url, project) => {
      api("PATCH", caseUrl(project, run, 1), { result: "fail", note: "blank page", version: 0 });
      cy.visit(`/projects/${project.id}/bugs/new?runCase=${run.cases[0]!.id}&run=${run.id}`);
      field("Title").should("have.value", "One");
      api("PATCH", caseUrl(project, run, 1), { result: "pass", version: 1 });
      button("Create bug").click();
      expectAnnounced(/no longer failed.*Create it again.*without the link/i);
      field("Actual").should("have.value", "blank page");
      button("Create bug").click();
      cy.contains("main h1", "BUG-1").should("be.visible");
      cy.contains("main", "Failed in a run").should("not.exist");
    });
  });

  it("the focus stays with the status when somebody else moved the bug first; Delete says it is for good", () => {
    signup();
    newProject().then((project) => {
      newBug(project.id, "Blank page").then((bug) => {
        cy.visit(`/projects/${project.id}/bugs/${bug.id}`);
        cy.contains("main h1", "BUG-1").should("be.visible");
        api("POST", `/projects/${project.id}/bugs/${bug.id}/transition`, { to: "in_progress" });
        button("Start work").focus();
        button("Start work").click();
        expectAnnounced(/Already in progress/i);
        cy.focused().should("have.text", "Mark fixed");
        cy.contains("main button", "Delete").click();
        dialog().should("contain.text", "This cannot be undone");
      });
    });
  });
});

describe("dialogs and late answers", () => {
  it("a dialog that the browser closed during the request comes back with the error", () => {
    signup();
    newProject().then((project) => {
      newCases(project, ["First"], ([id]) => {
        cy.intercept("DELETE", `/api/projects/${project.id}/cases/${id}`, unavailable(1000));
        cy.visit(`/projects/${project.id}/cases/${id}`);
        button("Delete").click();
        dialog().within(() => button("Delete").click());
        // What Chromium does on a second Escape, whatever the page says
        dialog().then(($el) => { ($el[0] as HTMLDialogElement).close(); });
        dialog().should("contain.text", "Could not delete test case");
        dialog().within(() => button("Cancel").click());
        cy.get("dialog[open]").should("not.exist");
      });
    });
  });

  it("a delete that answers late does not pull back a user who went on", () => {
    signup();
    newProject().then((project) => {
      newCases(project, ["First"], ([id]) => {
        cy.intercept("DELETE", `/api/projects/${project.id}/cases/${id}`, (req) => {
          req.on("response", (res) => { res.setDelay(1500); });
        }).as("late");
        cy.visit(`/projects/${project.id}/bugs`);
        cy.contains("nav a", "Test cases").click();
        cy.contains("main a", "First").click();
        button("Delete").click();
        dialog().within(() => button("Delete").click());
        cy.go(-2);
        cy.location("pathname").should("eq", `/projects/${project.id}/bugs`);
        cy.wait("@late");
        cy.wait(300);
        cy.location("pathname").should("eq", `/projects/${project.id}/bugs`);
      });
    });
  });

  it("removing a member who is gone already takes the row away", () => {
    signup("Mint").then((mint) => {
      signup("Nok");
      newProject().then((project) => {
        api("POST", `/projects/${project.id}/members`, { email: mint.email });
        cy.visit(`/projects/${project.id}/members`);
        cy.contains("main tr", "Mint").should("be.visible");
        api("DELETE", `/projects/${project.id}/members/${mint.id}`);
        button("Remove Mint").click();
        cy.get("dialog[open]").within(() => button("Remove").click());
        cy.contains("main tr", "Mint").should("not.exist");
      });
    });
  });
});
