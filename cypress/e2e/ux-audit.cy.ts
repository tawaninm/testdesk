// The critical and major findings of docs/ux-audit.md. Each one was a failing test here before it was fixed.
// (01, the delete dialog, is in cases.cy.ts.)
import {
  api, button, expectAnnounced, expectFieldError, field, login, newProject, resultButton, signup, uniqueEmail, PASSWORD, type S,
} from "../support/e2e.ts";
import { DEMO_PASSWORD, DEMO_USERS } from "../../shared/demo.ts";

const dialog = () => cy.get("dialog[open]");
const noDialog = () => cy.get("dialog[open]").should("not.exist");
const stop = (n: number) => cy.get('main ol[aria-label="Cases in this run"] button').eq(n - 1);
const current = (title: string) => cy.contains("main h2", title).should("be.visible");
const logInAgain = (password = PASSWORD) => dialog().should("contain.text", "Your session ended").within(() => {
  field("Password").should("have.focus").type(password, { log: false });
  button("Log in").click();
});

function newCases(project: S["Project"], titles: string[], done: (ids: string[]) => void, ids: string[] = []): void {
  const [title, ...rest] = titles;
  if (title === undefined) return done(ids);
  api<S["TestCase"]>("POST", `/projects/${project.id}/cases`, {
    title, preconditions: "", expectedResult: "It works", priority: "medium", steps: [{ action: "Try it", expected: "" }],
  }).then((tc) => newCases(project, rest, done, [...ids, tc.id]));
}

function withRun(titles: string[], test: (run: S["RunDetail"], url: string, project: S["Project"], user: S["User"]) => void): void {
  signup("Nok").then((user) => {
    newProject("Checkout").then((project) => {
      newCases(project, titles, (caseIds) => {
        api<S["RunDetail"]>("POST", `/projects/${project.id}/runs`, { name: "Sprint 12", type: "regression", caseIds })
          .then((run) => test(run, `/projects/${project.id}/runs/${run.id}`, project, user));
      });
    });
  });
}

function fillCase(title: string): void {
  field("Title").type(title);
  field("Action").type("Open the page");
  field("Expected result").type("It opens");
}

function fillBug(title: string): void {
  field("Title").type(title);
  field("Steps to reproduce").type("Open the page");
  field("Expected").type("It opens");
  field("Actual").type("It is blank");
}

describe("02 typed work when the session ends or on Log out", () => {
  it("the session ends: a new case stays on the page, and is saved after logging in again there", () => {
    signup();
    newProject().then((project) => {
      cy.visit(`/projects/${project.id}/cases/new`);
      fillCase("Written for ten minutes");
      cy.clearCookies();
      button("Save").click();
      logInAgain("not the password");
      dialog().should("contain.text", "Password is wrong");
      dialog().within(() => {
        field("Password").clear().type(PASSWORD, { log: false });
        button("Log in").click();
      });
      noDialog();
      field("Title").should("have.value", "Written for ten minutes");
      button("Save").click();
      cy.location("pathname").should("match", /\/cases\/[0-9a-f-]{36}$/);
      api<{ total: number }>("GET", `/projects/${project.id}/cases`).its("total").should("eq", 1);
    });
  });

  it("the session ends: a new bug and a run note stay as well", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(`/projects/${project.id}/bugs/new`);
      fillBug("Blank page");
      cy.clearCookies();
      button("Create bug").click();
      logInAgain();
      noDialog();
      button("Create bug").click();
      cy.location("pathname").should("match", /\/bugs\/[0-9a-f-]{36}$/);

      cy.visit(url);
      field("Note").type("the bank is down");
      cy.clearCookies();
      resultButton("Fail").click();
      logInAgain();
      noDialog();
      current("One");
      field("Note").should("have.value", "the bank is down");
      stop(1).should("have.attr", "aria-label").and("match", /untested/i); // nothing was saved, so nothing says so
      resultButton("Fail").click();
      stop(1).should("have.attr", "aria-label").and("match", /failed/i);
      api<S["RunDetail"]>("GET", `/projects/${project.id}/runs/${run.id}`)
        .then((r) => { expect(r.cases[0]).to.include({ result: "fail", note: "the bank is down" }); });
    });
  });

  it("the question can be put off to copy the text, and comes back with the next save", () => {
    signup();
    newProject().then((project) => {
      cy.visit(`/projects/${project.id}/cases/new`);
      fillCase("Copy me");
      cy.clearCookies();
      button("Save").click();
      dialog().within(() => button("Not now").click());
      noDialog();
      field("Title").should("have.value", "Copy me");
      button("Save").click();
      dialog().should("contain.text", "Your session ended");
    });
  });

  it("Log out asks first, on every form with unsaved text", () => {
    withRun(["One"], (_run, url, project) => {
      const forms: [string, () => void][] = [
        [`/projects/${project.id}/cases/new`, () => field("Title").type("Half")],
        [`/projects/${project.id}/bugs/new`, () => field("Title").type("Half")],
        [url, () => field("Note").type("Half")],
      ];
      for (const [path, type] of forms) {
        cy.visit(path);
        type();
        button("Log out").click();
        dialog().within(() => button("Keep editing").click());
        noDialog();
        cy.location("pathname").should("eq", path);
        cy.contains("header", "Nok").should("be.visible");
      }
      button("Log out").click();
      dialog().within(() => button("Discard").click());
      cy.location("pathname").should("eq", "/login");
    });
  });

  it("a log-out that failed says so, instead of leaving the session open behind the login page", () => {
    signup("Nok");
    cy.visit("/projects");
    cy.intercept("POST", "/api/auth/logout", { statusCode: 503, body: { error: { code: "service_unavailable", message: "x" } } });
    button("Log out").click();
    expectAnnounced(/could not log out/i);
    cy.location("pathname").should("eq", "/projects");
  });
});

describe("03 the cases of a run from the keyboard", () => {
  const walk = () => {
    stop(1).focus().type("{downArrow}");
    current("Two");
    stop(2).should("have.focus").type("{end}");
    current("Three");
    stop(3).should("have.focus").type("{upArrow}");
    current("Two");
    stop(2).should("have.focus").type("{home}");
    current("One");
    stop(1).should("have.focus");
  };

  it("arrows, Home and End reach every case of a closed run", () => {
    withRun(["One", "Two", "Three"], (run, url, project) => {
      api("POST", `/projects/${project.id}/runs/${run.id}/close`);
      cy.visit(url);
      cy.contains("main", "This run is closed").should("be.visible");
      walk();
    });
  });

  it("and of an open run with the shortcuts turned off", () => {
    withRun(["One", "Two", "Three"], (_run, url) => {
      cy.visit(url);
      field("Keyboard shortcuts").uncheck();
      walk();
    });
  });
});

describe("04 a conflict", () => {
  it("the line on the result sign says that nothing was saved, on screen, and never 'passed'", () => {
    const mint = uniqueEmail();
    api("POST", "/auth/signup", { email: mint, password: PASSWORD, displayName: "Mint" });
    withRun(["One", "Two", "Three"], (run, url, project, nok) => {
      api("POST", `/projects/${project.id}/members`, { email: mint });
      cy.viewport(1280, 720);
      cy.visit(url);
      current("One");
      login(mint);
      api("PATCH", `/projects/${project.id}/runs/${run.id}/cases/${run.cases[0]!.id}`, { result: "blocked", version: 0 });
      login(nok.email);
      resultButton("Pass").click();
      cy.contains('main [aria-live="polite"]', /One was not saved.*Mint.*blocked/).should(($line) => {
        const { top, bottom } = $line[0]!.getBoundingClientRect();
        expect(top >= 0 && bottom <= 720, `on screen (${top} to ${bottom})`).to.equal(true);
        expect($line.text()).not.to.match(/passed/i);
      });
    });
  });
});

describe("05 from a failure to its bug", () => {
  it("Create bug saves the note first, and the report has it", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      resultButton("Fail").click();
      field("Note").type("Shows a blank page");
      cy.contains("main a", "Create bug").click();
      cy.location("pathname").should("eq", `/projects/${project.id}/bugs/new`);
      noDialog();
      field("Actual").should("have.value", "Shows a blank page");
      api<S["RunDetail"]>("GET", `/projects/${project.id}/runs/${run.id}`)
        .then((r) => { expect(r.cases[0]).to.include({ result: "fail", note: "Shows a blank page" }); });
    });
  });

  it("when the note cannot be saved, the page stays and says so", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      resultButton("Fail").click();
      stop(1).should("have.attr", "aria-label").and("match", /failed/i);
      field("Note").type("Shows a blank page");
      cy.intercept("PATCH", `/api/projects/${project.id}/runs/${run.id}/cases/*`, { statusCode: 503, body: { error: { code: "service_unavailable", message: "x" } } });
      cy.contains("main a", "Create bug").click();
      expectAnnounced(/could not save note/i);
      cy.location("pathname").should("eq", url);
      field("Note").should("have.value", "Shows a blank page");
    });
  });
});

describe("06 the project switcher", () => {
  it("names the project of the page after Keep editing", () => {
    signup();
    newProject("Other project").then(() => {
      newProject("This project").then((project) => {
        cy.visit(`/projects/${project.id}/cases/new`);
        field("Title").type("Half");
        cy.get("#project-switcher").select("Other project");
        dialog().within(() => button("Keep editing").click());
        cy.location("pathname").should("eq", `/projects/${project.id}/cases/new`);
        cy.get("#project-switcher option:selected").should("have.text", "This project");
      });
    });
  });
});

describe("07 a failed result and its bug", () => {
  it("lead to each other, also in a closed run", () => {
    withRun(["One", "Two"], (run, url, project) => {
      const rc = run.cases[0]!;
      api("PATCH", `/projects/${project.id}/runs/${run.id}/cases/${rc.id}`, { result: "fail", version: 0 });
      cy.visit(`/projects/${project.id}/bugs/new?runCase=${rc.id}&run=${run.id}`);
      field("Title").should("have.value", "One");
      field("Actual").type("It is blank");
      button("Create bug").click();
      cy.contains("main h1", "BUG-1").should("be.visible");
      cy.contains("main a", "One").click();
      cy.location("pathname").should("eq", url);
      current("One");
      cy.contains("main a", "BUG-1").click();
      cy.contains("main h1", "BUG-1").should("be.visible");

      api("POST", `/projects/${project.id}/runs/${run.id}/close`);
      cy.visit(`${url}?case=${rc.id}`);
      cy.contains("main a", "BUG-1").should("be.visible");
    });
  });
});

describe("08 picking cases for a run", () => {
  it("Select all is written out on a laptop too", () => {
    withRun(["One", "Two"], (_run, _url, project) => {
      cy.viewport(1280, 720);
      cy.visit(`/projects/${project.id}/cases`);
      cy.contains("main label", "Select all").should("be.visible").click();
      button("Start run with 2 selected").should("be.visible");
    });
  });

  it("New run lists the cases before anything is typed, one by one or all at once", () => {
    withRun(["One", "Two", "Three"], (_run, _url, project) => {
      cy.visit(`/projects/${project.id}/runs/new`);
      cy.get('main ul[aria-label="Cases to add"] li').should("have.length", 3);
      cy.get('button[aria-label="Add Two"]').click();
      cy.get('main ul[aria-label="Cases to add"] li').should("have.length", 2);
      button("Add all 2").click();
      cy.get('main ul[aria-label="Cases in the new run"] li').should("have.length", 3);
      cy.focused().should("exist").and("not.match", "body");
      field("Name").type("Everything");
      button("Start run").click();
      cy.get("main").should("contain.text", "3 left");
    });
  });

  it("a project without cases leads to the first one", () => {
    signup();
    newProject().then((project) => {
      cy.visit(`/projects/${project.id}/runs/new`);
      cy.contains("main a", "Write your first test case").click();
      cy.location("pathname").should("eq", `/projects/${project.id}/cases/new`);
    });
  });
});

describe("09 leaving New run", () => {
  it("asks before it drops the name and the cases, and not when there is nothing to lose", () => {
    withRun(["One", "Two"], (run, _url, project) => {
      const url = `/projects/${project.id}/runs/new`;
      cy.visit(`${url}?cases=${run.cases[0]!.caseId}`);
      cy.get('main ul[aria-label="Cases in the new run"] li').should("have.length", 1);
      cy.contains("nav a", "Members").click();
      cy.location("pathname").should("eq", `/projects/${project.id}/members`);

      cy.visit(url);
      cy.get('button[aria-label="Add One"]').click();
      cy.contains("nav a", "Test cases").click();
      dialog().within(() => button("Keep editing").click());
      cy.location("pathname").should("eq", url);
      cy.get('main ul[aria-label="Cases in the new run"] li').should("have.length", 1);
      cy.contains("nav a", "Test cases").click();
      dialog().within(() => button("Discard").click());
      cy.location("pathname").should("eq", `/projects/${project.id}/cases`);
    });
  });
});

describe("10 Thai text is marked as Thai (WCAG 3.1.2)", () => {
  const THAI = /[฀-๿]/;

  /** Every text and field value with Thai in it whose nearest lang is not "th". */
  function unmarked(doc: Document): string[] {
    const found: string[] = [];
    const add = (el: Element | null, text: string) => {
      if (THAI.test(text) && el?.closest("[lang]")?.getAttribute("lang") !== "th") found.push(text.trim().slice(0, 60));
    };
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) add(walker.currentNode.parentElement, walker.currentNode.textContent ?? "");
    doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach((el) => add(el, el.value));
    return found;
  }

  it("on every page of the Thai sample project", () => {
    api("POST", "/auth/login", { email: DEMO_USERS[0].email, password: DEMO_PASSWORD });
    api<S["ProjectSummary"][]>("GET", "/projects").then((projects) => {
      const base = `/projects/${projects.find((p) => THAI.test(p.name))!.id}`;
      const first = <T>(path: string) => api<{ items: T[] }>("GET", `${base}${path}`).then(({ items }) => items[0]!);
      first<S["TestCase"]>("/cases").then((tc) => {
        first<S["RunSummary"]>("/runs").then((run) => {
          first<S["Bug"]>("/bugs").then((bug) => {
            const paths = ["", "/cases", `/cases/${tc.id}`, "/runs", `/runs/new?cases=${tc.id}`, `/runs/${run.id}`, "/bugs", `/bugs/${bug.id}`, "/members"];
            for (const path of ["/projects", ...paths.map((p) => base + p)]) {
              cy.visit(path);
              cy.get("main [data-stop]").should("exist");
              cy.document().should((doc) => {
                expect(THAI.test(doc.body.textContent ?? ""), `Thai on ${path}`).to.equal(true);
                expect(unmarked(doc), `not marked on ${path}`).to.deep.equal([]);
              });
            }
          });
        });
      });
    });
  });
});

describe("11 a link opened while logged out", () => {
  it("is where you are after logging in, by hand and after the session ended", () => {
    withRun(["One", "Two"], (run, url, _project, user) => {
      const link = `${url}?case=${run.cases[1]!.id}`;
      cy.clearCookies();
      cy.visit(link);
      cy.location("pathname").should("eq", "/login");
      field("Email").type(user.email);
      field("Password").type(PASSWORD, { log: false });
      button("Log in").click();
      cy.location("pathname").should("eq", url);
      current("Two");
      cy.clearCookies();
      cy.contains("nav a", "Runs").click();
      cy.location("pathname").should("eq", "/login");
      field("Email").type(user.email);
      field("Password").type(PASSWORD, { log: false });
      button("Log in").click();
      cy.location("pathname").should("eq", `${url.slice(0, url.lastIndexOf("/"))}`);
    });
  });

  it("never leads out of the app (A01, open redirect)", () => {
    signup().then(({ email }) => {
      for (const next of ["https://example.com/", "//example.com/", "/\\example.com", "javascript:alert(1)", "/login", "/nowhere"]) {
        cy.clearCookies();
        cy.visit(`/login?next=${encodeURIComponent(next)}`);
        field("Email").type(email);
        field("Password").type(PASSWORD, { log: false });
        button("Log in").click();
        cy.location("href").should("eq", `${Cypress.config("baseUrl")}/projects`);
      }
    });
  });
});

describe("12 deleting a project", () => {
  it("the owner can, after a question that names it", () => {
    signup();
    newProject("Made by mistake").then((project) => {
      cy.visit(`/projects/${project.id}/members`);
      button("Delete project").click();
      dialog().should("contain.text", "Made by mistake").within(() => {
        button("Cancel").should("have.focus").click();
      });
      button("Delete project").should("have.focus").click();
      dialog().within(() => button("Delete project").click());
      cy.location("pathname").should("eq", "/projects");
      expectAnnounced(/deleted.*made by mistake/i);
      cy.contains("No projects yet").should("be.visible");
      cy.get("#project-switcher option").should("not.contain.text", "Made by mistake");
      cy.request({ url: `/api/projects/${project.id}`, failOnStatusCode: false }).its("status").should("eq", 404);
    });
  });

  it("a member is not offered it", () => {
    const mint = uniqueEmail();
    api("POST", "/auth/signup", { email: mint, password: PASSWORD, displayName: "Mint" });
    signup();
    newProject().then((project) => {
      api("POST", `/projects/${project.id}/members`, { email: mint });
      login(mint);
      cy.visit(`/projects/${project.id}/members`);
      cy.contains("main tr", "Mint").should("be.visible");
      cy.contains("button", "Delete project").should("not.exist");
    });
  });

  it("an email without an account says what to do", () => {
    signup();
    newProject().then((project) => {
      cy.visit(`/projects/${project.id}/members`);
      field("Email").type(uniqueEmail());
      button("Add member").click();
      expectFieldError("Email", /sign up first/i);
    });
  });
});
