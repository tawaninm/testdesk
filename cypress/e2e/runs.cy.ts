// Runs: list, new run, run detail with keys, conflicts, notes, close, export (docs/pages.md, Screen: run; AC4).
import {
  api, button, checkEveryWidth, expectAnnounced, expectFieldError, field, login, newProject, resultButton, signup, uniqueEmail,
  PASSWORD, type S,
} from "../support/e2e.ts";

const stop = (n: number) => cy.get('main ol[aria-label="Cases in this run"] button').eq(n - 1);
const stopIs = (n: number, label: RegExp) => stop(n).should("have.attr", "aria-label").and("match", label);
const current = (title: string) => cy.contains("main h2", title).should("be.visible");
const press = (key: string) => cy.get("body").type(key);
const slow = (req: { on(event: "response", run: (res: { setDelay(ms: number): void }) => void): void }) => {
  req.on("response", (res) => { res.setDelay(1500); });
};

function newCase(projectId: string, title: string) {
  return api<S["TestCase"]>("POST", `/projects/${projectId}/cases`, {
    title, preconditions: `Before ${title}`, expectedResult: `After ${title}`, priority: "medium",
    steps: [{ action: `Open ${title}`, expected: "It opens" }, { action: "Press Pay", expected: "The receipt opens" }],
  });
}

/** Makes the cases one after the other and hands over their ids in the same order. */
function newCases(projectId: string, titles: string[], done: (ids: string[]) => void, ids: string[] = []): void {
  const [title, ...rest] = titles;
  if (title === undefined) return done(ids);
  newCase(projectId, title).then((tc) => newCases(projectId, rest, done, [...ids, tc.id]));
}

/** Logged-in user with a project and an open run of these cases. */
function withRun(titles: string[], test: (run: S["RunDetail"], url: string, project: S["Project"]) => void): void {
  signup("Nok");
  newProject("Checkout").then((project) => {
    newCases(project.id, titles, (caseIds) => {
      api<S["RunDetail"]>("POST", `/projects/${project.id}/runs`, { name: "Sprint 12", type: "regression", caseIds }).then((run) => {
        test(run, `/projects/${project.id}/runs/${run.id}`, project);
      });
    });
  });
}

const saved = (project: S["Project"], run: S["RunDetail"]) => api<S["RunDetail"]>("GET", `/projects/${project.id}/runs/${run.id}`);

function setByApi(project: S["Project"], run: S["RunDetail"], n: number, body: { result: S["Result"]; note?: string; version: number }) {
  return api<S["RunCase"]>("PATCH", `/projects/${project.id}/runs/${run.id}/cases/${run.cases[n - 1]!.id}`, body);
}

describe("runs list", () => {
  it("starts empty and leads to a new run", () => {
    signup();
    newProject().then((project) => {
      cy.visit(`/projects/${project.id}/runs`);
      cy.contains("No runs yet").should("be.visible");
      cy.contains("main a", "New run").click();
      cy.location("pathname").should("eq", `/projects/${project.id}/runs/new`);
    });
  });

  it("shows every count in words, the pass rate, who started it and whether it is open", () => {
    withRun(["One", "Two", "Three", "Four"], (run, url, project) => {
      setByApi(project, run, 1, { result: "pass", version: 0 });
      setByApi(project, run, 2, { result: "fail", version: 0 });
      setByApi(project, run, 3, { result: "skipped", version: 0 });
      cy.visit(`/projects/${project.id}/runs`);
      cy.contains("main tr", "Sprint 12")
        .should("contain.text", "1 passed").and("contain.text", "1 failed").and("contain.text", "1 skipped").and("contain.text", "1 untested")
        .and("not.contain.text", "0 blocked")
        .and("contain.text", "50%").and("contain.text", "Nok").and("contain.text", "open").and("contain.text", "regression");
      cy.contains("main a", "Sprint 12").click();
      cy.location("pathname").should("eq", url);
    });
  });

  it("shows an error with Retry when the list cannot load", () => {
    withRun(["One"], (_run, _url, project) => {
      let calls = 0;
      cy.intercept("GET", `/api/projects/${project.id}/runs*`, (req) => {
        calls += 1;
        if (calls === 1) req.reply({ statusCode: 503, body: { error: { code: "unavailable", message: "x" } } });
        else req.continue();
      });
      cy.visit(`/projects/${project.id}/runs`);
      button("Retry").click();
      cy.contains("main tr", "Sprint 12").should("be.visible");
    });
  });
});

describe("new run", () => {
  it("takes the cases picked on the cases screen, lets one go, finds one more, and opens the run", () => {
    signup();
    newProject().then((project) => {
      newCases(project.id, ["First", "Second", "Third"], () => {
        cy.visit(`/projects/${project.id}/cases`);
        cy.get('input[aria-label="Select First"]').check();
        cy.get('input[aria-label="Select Second"]').check();
        button("Start run with 2 selected").click();
        cy.get('main ul[aria-label="Cases in the new run"] li').should("have.length", 2);
        cy.get('button[aria-label="Remove Second"]').click();
        cy.focused().should("exist").and("not.match", "body");
        field("Add cases").type("thi");
        cy.get('button[aria-label="Add Third"]').click();
        cy.get('main ul[aria-label="Cases in the new run"] li').should("have.length", 2);
        field("Name").type("Smoke before release");
        cy.contains("label", "smoke").click();
        button("Start run").click();
        cy.location("pathname").should("match", new RegExp(`^/projects/${project.id}/runs/[0-9a-f-]{36}$`));
        cy.contains("main h1", "Smoke before release").should("be.visible");
        api<{ items: S["RunSummary"][] }>("GET", `/projects/${project.id}/runs`).then(({ items }) => {
          expect(items).to.have.length(1);
          expect(items[0]).to.include({ name: "Smoke before release", type: "smoke" });
          expect(items[0]!.counts.untested).to.equal(2);
        });
      });
    });
  });

  it("says what is missing without calling the API, and leaves out cases that are gone", () => {
    signup();
    newProject().then((project) => {
      cy.intercept("POST", `/api/projects/${project.id}/runs`, cy.spy().as("create"));
      cy.visit(`/projects/${project.id}/runs/new?cases=${crypto.randomUUID()},not-an-id`);
      cy.contains("main", /2 cases .*(not found|no longer)/i).should("be.visible");
      button("Start run").click();
      expectFieldError("Name", /./);
      field("Name").should("have.focus");
      expectAnnounced(/at least one case/i);
      cy.get("@create").should("not.have.been.called");
    });
  });

  it("a double click on a slow Start run makes one run", () => {
    signup();
    newProject().then((project) => {
      newCases(project.id, ["Only"], ([id]) => {
        cy.intercept("POST", `/api/projects/${project.id}/runs`, slow);
        cy.visit(`/projects/${project.id}/runs/new?cases=${id}`);
        field("Name").type("Once");
        button("Start run").dblclick();
        cy.contains("main h1", "Once").should("be.visible");
        api<{ total: number }>("GET", `/projects/${project.id}/runs`).its("total").should("eq", 1);
      });
    });
  });

  it("does not pull you back when you leave while the run is being created", () => {
    signup();
    newProject().then((project) => {
      newCases(project.id, ["Only"], ([id]) => {
        cy.intercept("POST", `/api/projects/${project.id}/runs`, slow).as("create");
        cy.visit(`/projects/${project.id}/runs/new?cases=${id}`);
        field("Name").type("Left early");
        button("Start run").click();
        cy.contains("nav a", "Members").click();
        cy.get("dialog[open]").within(() => button("Discard").click());
        cy.wait("@create");
        cy.wait(500); // time for a wrong redirect to happen
        cy.location("pathname").should("eq", `/projects/${project.id}/members`);
      });
    });
  });
});

describe("running the cases", () => {
  it("shows the copy of the case, saves a result, says so and moves to the next untested case", () => {
    withRun(["One", "Two", "Three"], (run, url, project) => {
      cy.visit(url);
      current("One");
      cy.get("main").should("contain.text", "Before One").and("contain.text", "Open One").and("contain.text", "After One").and("contain.text", "3 left");
      resultButton("Pass").click();
      expectAnnounced(/One.*passed.*2 left/i);
      stopIs(1, /passed/i);
      current("Two");
      stop(2).should("have.attr", "aria-current", "true");
      saved(project, run).then((r) => { expect(r.cases.map((c) => c.result)).to.deep.equal(["pass", "untested", "untested"]); });
      cy.reload();
      stopIs(1, /passed/i);
    });
  });

  it("works from the keyboard: P F B S set a result, arrows move, U takes the last one back", () => {
    withRun(["One", "Two", "Three", "Four"], (run, url, project) => {
      cy.visit(url);
      current("One");
      press("p");
      current("Two");
      press("b");
      current("Three");
      press("s");
      current("Four");
      press("{leftArrow}");
      current("Three");
      press("{rightArrow}");
      current("Four");
      press("u");
      current("Three");
      stopIs(3, /untested/i);
      expectAnnounced(/Three.*untested again/i);
      saved(project, run).then((r) => { expect(r.cases.map((c) => c.result)).to.deep.equal(["pass", "blocked", "untested", "untested"]); });
    });
  });

  it("the keys can be turned off, stay off after a reload, and never fire while typing", () => {
    withRun(["One", "Two"], (_run, url) => {
      cy.visit(url);
      current("One");
      field("Note").type("pfbsu");
      field("Note").should("have.value", "pfbsu");
      stopIs(1, /untested/i);
      field("Note").clear().blur();
      field("Keyboard shortcuts").should("be.checked").uncheck().blur();
      press("p");
      stopIs(1, /untested/i);
      cy.reload();
      current("One");
      field("Keyboard shortcuts").should("not.be.checked");
      press("p");
      stopIs(1, /untested/i);
    });
  });

  it("'Fails here' on a step fails the case and starts the note with the step; then a bug can be made", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      cy.get('button[aria-label="Step 2 fails here"]').click();
      field("Note").should("have.focus").and("have.value", "Step 2: ");
      stopIs(1, /failed/i);
      current("One");
      cy.wait(300); // the answer of the server must not touch what is being typed
      field("Note").type("no receipt");
      cy.get('button[aria-label="Step 1 fails here"]').click();
      field("Note").should("have.value", "Step 1: no receipt");
      cy.get('button[aria-label="Step 2 fails here"]').click();
      button("Save note").click();
      expectAnnounced(/note saved/i);
      cy.contains("main a", "Create bug").should("have.attr", "href", `/projects/${project.id}/bugs/new?runCase=${run.cases[0]!.id}&run=${run.id}`);
      saved(project, run).then((r) => { expect(r.cases[0]).to.include({ result: "fail", note: "Step 2: no receipt" }); });
      field("Note").type(" at all");
      button("Save note").click();
      expectAnnounced(/note saved/i);
      saved(project, run).then((r) => { expect(r.cases[0]).to.include({ result: "fail", note: "Step 2: no receipt at all" }); });
      button("Next untested").click();
      current("Two");
      field("Note").should("have.value", "");
    });
  });

  it("keeps an unsaved note with its own case, and asks before leaving the page with one", () => {
    withRun(["One", "Two"], (_run, url) => {
      cy.visit(url);
      field("Note").type("for one");
      stop(2).click();
      field("Note").should("have.value", "");
      stop(1).click();
      field("Note").should("have.value", "for one");
      cy.contains("nav a", "Members").click();
      cy.get("dialog[open]").within(() => button("Keep editing").click());
      cy.location("pathname").should("eq", url);
      field("Note").should("have.value", "for one");
    });
  });

  it("ends with the pass rate, leaving out skipped cases", () => {
    withRun(["One", "Two", "Three"], (_run, url) => {
      cy.visit(url);
      resultButton("Pass").click();
      current("Two");
      resultButton("Blocked").click();
      current("Three");
      resultButton("Skip").click();
      cy.get("main").should("contain.text", "50% passed").and("contain.text", "1 of 2");
      cy.focused().should("contain.text", "50% passed");
      stop(2).click();
      current("Two"); // a finished run can still be corrected
    });
  });
});

describe("slow answers and other testers", () => {
  it("a late answer lands on its own case, and a note typed meanwhile is kept", () => {
    withRun(["One", "Two", "Three"], (run, url, project) => {
      cy.visit(url);
      current("One");
      cy.intercept("PATCH", `/api/projects/${project.id}/runs/${run.id}/cases/*`, slow).as("save");
      resultButton("Fail").click();
      field("Note").type("typed while saving");
      cy.wait("@save");
      stopIs(1, /failed/i);
      field("Note").should("have.value", "typed while saving");
      stop(2).click();
      resultButton("Pass").click();
      stop(3).click();
      cy.wait("@save");
      stopIs(2, /passed/i);
      current("Three"); // where the tester went, not where the answer would have gone
      stopIs(3, /untested/i);
    });
  });

  it("a double click on a slow result sends it once", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      current("One");
      const sent = cy.spy();
      cy.intercept("PATCH", `/api/projects/${project.id}/runs/${run.id}/cases/*`, (req) => { sent(); slow(req); }).as("save");
      resultButton("Fail").dblclick();
      cy.wait("@save");
      stopIs(1, /failed/i);
      cy.wait(300).then(() => { expect(sent).to.have.callCount(1); });
    });
  });

  it("shows the newer result and who set it when somebody was faster, and keeps your note", () => {
    const mali = uniqueEmail();
    api("POST", "/auth/signup", { email: mali, password: PASSWORD, displayName: "Mali" });
    signup("Nok").then((nok) => {
      newProject().then((project) => {
        api("POST", `/projects/${project.id}/members`, { email: mali });
        newCases(project.id, ["One", "Two"], (caseIds) => {
          api<S["RunDetail"]>("POST", `/projects/${project.id}/runs`, { name: "Shared", type: "uat", caseIds }).then((run) => {
            cy.visit(`/projects/${project.id}/runs/${run.id}`);
            current("One");
            field("Note").type("mine");
            login(mali);
            setByApi(project, run, 1, { result: "blocked", note: "bank is down", version: 0 });
            login(nok.email);
            resultButton("Pass").click();
            cy.contains('main [role="alert"], main [aria-live]', /Mali.*blocked/i).should("be.visible").and("contain.text", "bank is down");
            stopIs(1, /blocked/i);
            current("One");
            field("Note").should("have.value", "mine");
            saved(project, run).then((r) => { expect(r.cases[0]).to.include({ result: "blocked", note: "bank is down" }); });
            resultButton("Pass").click(); // now on purpose, over the newer one
            stopIs(1, /passed/i);
          });
        });
      });
    });
  });

  it("puts the old result back and says so when a result cannot be saved", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      current("One");
      cy.intercept("PATCH", `/api/projects/${project.id}/runs/${run.id}/cases/*`, { statusCode: 503, body: { error: { code: "unavailable", message: "x" } } });
      resultButton("Pass").click();
      expectAnnounced(/try again/i);
      stopIs(1, /untested/i);
      current("One");
    });
  });
});

describe("closing and export", () => {
  it("closes after a confirmation, and a closed run is read only", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      button("Close run").click();
      cy.get("dialog[open]").should("contain.text", "2 untested").within(() => button("Cancel").click());
      button("Close run").should("have.focus").click();
      cy.get("dialog[open]").within(() => button("Close run").click());
      cy.contains("main", "This run is closed").should("be.visible");
      cy.get('[role="group"][aria-label="Result"]').should("not.exist");
      cy.contains("button", "Close run").should("not.exist");
      press("p");
      stopIs(1, /untested/i);
      saved(project, run).its("status").should("eq", "closed");
    });
  });

  it("says that the run was closed when somebody closes it under you", () => {
    withRun(["One"], (run, url, project) => {
      cy.visit(url);
      current("One");
      api("POST", `/projects/${project.id}/runs/${run.id}/close`);
      resultButton("Pass").click();
      cy.contains("main", "This run is closed").should("be.visible");
      stopIs(1, /untested/i);
    });
  });

  it("exports the results as CSV", () => {
    withRun(["Refund in full"], (_run, url) => {
      cy.visit(url);
      cy.contains("main a", "Export CSV").should("have.attr", "href").then((href) => {
        cy.request(String(href)).then((res) => {
          expect(res.headers["content-type"]).to.contain("text/csv");
          expect(res.body).to.contain("Refund in full");
        });
      });
    });
  });

  it("a run that does not exist says so, with a way back", () => {
    signup();
    newProject().then((project) => {
      for (const id of [crypto.randomUUID(), "not-a-uuid"]) {
        cy.visit(`/projects/${project.id}/runs/${id}`);
        cy.contains("main", /not found/i).should("be.visible");
        cy.contains("main a", /runs/i).should("have.attr", "href", `/projects/${project.id}/runs`);
      }
    });
  });
});

describe("runs at every width", () => {
  it("has no sideways scroll and no serious axe finding: list, new run, running, finished, closed", () => {
    withRun(["Unbroken".repeat(20), "จ่ายเงินด้วยบัตรที่บันทึกไว้", "Three"], (run, url, project) => {
      cy.visit(`/projects/${project.id}/runs`);
      cy.contains("main tr", "Sprint 12").should("be.visible");
      checkEveryWidth();
      cy.visit(`/projects/${project.id}/runs/new?cases=${run.cases[0]!.caseId}`);
      cy.get('main ul[aria-label="Cases in the new run"] li').should("have.length", 1);
      checkEveryWidth();
      cy.visit(url);
      resultButton("Fail").click();
      cy.contains("main a", "Create bug").should("be.visible");
      checkEveryWidth();
      button("Next untested").click();
      resultButton("Pass").click();
      current("Three");
      resultButton("Skip").click();
      cy.get("main").should("contain.text", "50% passed");
      checkEveryWidth();
      button("Close run").click();
      cy.get("dialog[open]").within(() => button("Close run").click());
      cy.contains("main", "This run is closed").should("be.visible");
      checkEveryWidth();
    });
  });

  it("the result buttons can be reached on a phone without scrolling past the case", () => {
    withRun(["One", "Two"], (_run, url) => {
      cy.viewport(375, 700);
      cy.visit(url);
      current("One");
      resultButton("Pass").should(($b) => {
        const r = $b[0]!.getBoundingClientRect();
        expect(r.top >= 0 && r.bottom <= 700, "on screen").to.equal(true);
      });
    });
  });
});

describe("found in review", () => {
  const inView = (height: number) => ($el: JQuery<HTMLElement>) => {
    const { top, bottom } = $el[0]!.getBoundingClientRect();
    expect(top >= 0 && bottom <= height, `on screen (${Math.round(top)} to ${Math.round(bottom)} of ${height})`).to.equal(true);
  };
  const saveUrl = (project: S["Project"], run: S["RunDetail"], n: number) => `/api/projects/${project.id}/runs/${run.id}/cases/${run.cases[n - 1]!.id}`;

  // Moving the page back while the next result is being given would put that result on the wrong case.
  it("a late conflict names its case and leaves the tester where they are", () => {
    withRun(["One", "Two", "Three"], (run, url, project) => {
      cy.visit(url);
      current("One");
      setByApi(project, run, 1, { result: "blocked", note: "bank is down", version: 0 });
      cy.intercept("PATCH", saveUrl(project, run, 1), slow).as("late");
      resultButton("Pass").click();
      current("Two");
      resultButton("Pass").click();
      current("Three");
      cy.wait("@late");
      expectAnnounced(/One.*blocked/i);
      stopIs(1, /blocked/i);
      current("Three");
    });
  });

  it("a late failure to save names its case and leaves the tester where they are", () => {
    withRun(["One", "Two", "Three"], (run, url, project) => {
      cy.visit(url);
      current("One");
      cy.intercept("PATCH", saveUrl(project, run, 1), { delay: 1500, statusCode: 503, body: { error: { code: "unavailable", message: "x" } } }).as("late");
      resultButton("Pass").click();
      current("Two");
      resultButton("Pass").click();
      current("Three");
      cy.wait("@late");
      expectAnnounced(/One.*try again/i);
      stopIs(1, /untested/i);
      current("Three");
    });
  });

  it("closing a run does not drop a typed note in silence", () => {
    withRun(["One", "Two"], (_run, url) => {
      cy.visit(url);
      field("Note").type("typed for ten minutes");
      button("Close run").click();
      cy.get("dialog[open]").should("contain.text", "unsaved note").within(() => button("Close run").click());
      cy.contains("main", "This run is closed").should("be.visible");
      cy.contains("main section", "Not saved").should("contain.text", "typed for ten minutes");
    });
  });

  it("a note typed while somebody else closed the run can still be copied", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.visit(url);
      field("Note").type("typed for ten minutes");
      api("POST", `/projects/${project.id}/runs/${run.id}/close`);
      resultButton("Fail").click();
      cy.contains("main", "This run is closed").should("be.visible");
      cy.contains("main section", "Not saved").should("contain.text", "typed for ten minutes");
    });
  });

  it("Undo keeps a note that was typed after the result", () => {
    withRun(["One", "Two"], (_run, url) => {
      cy.visit(url);
      resultButton("Fail").click();
      stopIs(1, /failed/i);
      field("Note").type("not lost");
      button("Undo").click();
      stopIs(1, /untested/i);
      field("Note").should("have.value", "not lost");
    });
  });

  it("after saving the note of a passed case the focus stays in the note", () => {
    withRun(["One", "Two"], (_run, url) => {
      cy.visit(url);
      resultButton("Pass").click();
      stop(1).click();
      current("One");
      field("Note").type("slow, but fine");
      button("Save note").focus().click();
      expectAnnounced(/note saved/i);
      field("Note").should("have.focus");
    });
  });

  it("on a laptop the result buttons, what was just done and Undo are on screen without scrolling", () => {
    withRun(["One", "Two"], (run, url, project) => {
      cy.viewport(1280, 720);
      cy.visit(url);
      current("One");
      cy.get('[role="group"][aria-label="Result"]').should(inView(720));
      press("p");
      current("Two");
      cy.contains('[aria-live="polite"]', /One passed/).should(inView(720));
      button("Undo").should(inView(720));
      cy.intercept("PATCH", saveUrl(project, run, 2), { statusCode: 503, body: { error: { code: "unavailable", message: "x" } } });
      press("p");
      cy.contains('[aria-live="polite"]', /Two.*try again/).should(inView(720));
    });
  });

  it("after Fail the note and Create bug stand above the result buttons, not under them", () => {
    withRun(["One", "Two"], (_run, url) => {
      for (const [width, height] of [[1280, 720], [820, 900], [375, 700]] as const) {
        cy.viewport(width, height);
        cy.visit(url);
        current("One");
        press("f");
        cy.contains("main a", "Create bug").should(($link) => {
          const sign = Cypress.$('[role="group"][aria-label="Result"]')[0]!.getBoundingClientRect();
          const link = $link[0]!.getBoundingClientRect();
          expect(link.top >= 0 && link.bottom <= sign.top, `link ends at ${link.bottom}, buttons start at ${sign.top}`).to.equal(true);
        });
        button("Undo").click();
        stopIs(1, /untested/i);
      }
    });
  });

  it("the next case starts at its title, and its stop stays on screen", () => {
    withRun(Array.from({ length: 14 }, (_, i) => `Case ${i + 1}`), (_run, url) => {
      cy.viewport(1280, 520);
      cy.visit(url);
      current("Case 1");
      resultButton("Pass").scrollIntoView().click();
      cy.contains("main h2", "Case 2").should(inView(520));
      for (let i = 0; i < 10; i++) press("{rightArrow}");
      cy.contains("main h2", "Case 12").should(inView(520));
      stop(12).should(inView(520));
      cy.viewport(375, 700);
      cy.scrollTo("bottom");
      stop(14).click();
      cy.contains("main h2", "Case 14").should(inView(700));
    });
  });

  it("Enter in the case search searches; it does not start the run", () => {
    signup();
    newProject().then((project) => {
      newCases(project.id, ["First", "Second"], ([id]) => {
        cy.intercept("POST", `/api/projects/${project.id}/runs`, cy.spy().as("create"));
        cy.visit(`/projects/${project.id}/runs/new?cases=${id}`);
        cy.get('main ul[aria-label="Cases in the new run"] li').should("have.length", 1);
        field("Name").type("Too early");
        field("Add cases").type("sec{enter}");
        cy.get('button[aria-label="Add Second"]').should("be.visible");
        cy.get("@create").should("not.have.been.called");
      });
    });
  });

  it("Start run waits for the cases from the link", () => {
    signup();
    newProject().then((project) => {
      newCases(project.id, ["Slow to load"], ([id]) => {
        cy.intercept("GET", `/api/projects/${project.id}/cases/${id}`, slow);
        cy.visit(`/projects/${project.id}/runs/new?cases=${id}`);
        field("Name").type("Quick");
        button("Start run").click();
        cy.contains("main h1", "Quick").should("be.visible");
        cy.get("main").should("contain.text", "1 left");
      });
    });
  });

  it("does not round a run with a failure up to 100%", () => {
    withRun(["One"], (_run, _url, project) => {
      cy.intercept("GET", `/api/projects/${project.id}/runs*`, (req) => {
        req.continue((res) => { (res.body as { items: S["RunSummary"][] }).items[0]!.passRate = 299 / 300; });
      });
      cy.visit(`/projects/${project.id}/runs`);
      cy.contains("main tr", "Sprint 12").should("contain.text", "99%").and("not.contain.text", "100%");
    });
  });
});
