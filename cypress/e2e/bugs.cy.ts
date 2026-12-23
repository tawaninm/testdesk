// Bugs: list with filters, form from a failed result, status buttons, delete (docs/pages.md, Screen: bugs; AC5).
import {
  api, button, checkEveryWidth, expectAnnounced, expectFieldError, field, newProject, signup, type S,
} from "../support/e2e.ts";

const row = (text: string) => cy.contains("main tr", text);
const status = (text: string) => cy.get("main [data-status]").should("have.text", text);
const unavailable = { statusCode: 503, body: { error: { code: "unavailable", message: "x" } } };

function withProject(run: (project: S["Project"], bugsUrl: string) => void) {
  signup("Nok");
  newProject("Checkout").then((project) => run(project, `/projects/${project.id}/bugs`));
}

function newBug(projectId: string, input: Partial<S["BugInput"]> & { title: string }) {
  return cy.request<S["Bug"]>({
    method: "POST",
    url: `/api/projects/${projectId}/bugs`,
    headers: { Origin: Cypress.config("baseUrl") ?? "", "Idempotency-Key": crypto.randomUUID() },
    body: { stepsToReproduce: "Open the cart", expected: "It opens", actual: "It does not", severity: "major", ...input },
  }).its("body");
}

const move = (projectId: string, bugId: string, to: S["BugStatus"]) =>
  api<S["Bug"]>("POST", `/projects/${projectId}/bugs/${bugId}/transition`, { to });
const bugs = (projectId: string) => api<{ items: S["Bug"][]; total: number }>("GET", `/projects/${projectId}/bugs`);

/** A run with one case that failed with a note. */
function withFailedCase(test: (project: S["Project"], run: S["RunDetail"], formUrl: string) => void) {
  withProject((project, bugsUrl) => {
    api<S["TestCase"]>("POST", `/projects/${project.id}/cases`, {
      title: "Pay with a saved card", preconditions: "One card is saved", expectedResult: "The order is paid once", priority: "high",
      steps: [{ action: "Open the cart", expected: "Items are listed" }, { action: "Press Pay", expected: "The receipt opens" }],
    }).then((tc) => {
      api<S["RunDetail"]>("POST", `/projects/${project.id}/runs`, { name: "Sprint 12", type: "smoke", caseIds: [tc.id] }).then((run) => {
        const runCase = run.cases[0]!.id;
        api("PATCH", `/projects/${project.id}/runs/${run.id}/cases/${runCase}`, { result: "fail", note: "Step 2: no receipt", version: 0 });
        test(project, run, `${bugsUrl}/new?runCase=${runCase}&run=${run.id}`);
      });
    });
  });
}

function fillBug(title: string) {
  field("Title").type(title);
  field("Steps to reproduce").type("Open the cart");
  field("Expected").type("It opens");
  field("Actual").type("It does not");
  field("Severity").select("critical");
}

describe("bug list", () => {
  it("starts empty and leads to the form", () => {
    withProject((_project, url) => {
      cy.visit(url);
      cy.contains("No bugs yet").should("be.visible");
      cy.contains("main a", "New bug").click();
      cy.location("pathname").should("eq", `${url}/new`);
    });
  });

  it("filters by status and severity, keeps the filters when coming back, and says when nothing matches", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Paid twice", severity: "blocker" }).then((bug) => { move(project.id, bug.id, "in_progress"); });
      newBug(project.id, { title: "Wrong total", severity: "blocker" });
      newBug(project.id, { title: "Typo", severity: "minor" });
      cy.visit(url);
      row("Paid twice").should("contain.text", "BUG-1").and("contain.text", "blocker").and("contain.text", "in progress");
      cy.get("main tbody tr").should("have.length", 3);
      field("Severity").select("blocker");
      cy.get("main tbody tr").should("have.length", 2);
      field("Status").select("in progress");
      cy.get("main tbody tr").should("have.length", 1);
      cy.location("search").should("contain", "status=in_progress").and("contain", "severity=blocker");
      cy.contains("main a", "Paid twice").click();
      field("Title").should("have.value", "Paid twice");
      cy.go("back");
      field("Severity").find("option:selected").should("have.text", "blocker");
      cy.get("main tbody tr").should("have.length", 1);
      field("Status").select("closed");
      cy.contains(/no bug matches/i).should("be.visible");
      button("Clear filters").click();
      cy.get("main tbody tr").should("have.length", 3);
    });
  });

  it("can show every bug that is not fixed yet, also from a link", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Waiting" });
      newBug(project.id, { title: "Being fixed" }).then((bug) => { move(project.id, bug.id, "in_progress"); });
      newBug(project.id, { title: "Done", severity: "minor" }).then((bug) => {
        move(project.id, bug.id, "in_progress");
        move(project.id, bug.id, "fixed");
      });
      cy.visit(url);
      cy.get("main tbody tr").should("have.length", 3);
      field("Status").select("not fixed yet");
      cy.get("main tbody tr").should("have.length", 2);
      cy.contains("main tr", "Done").should("not.exist");
      cy.location("search").should("contain", "status=not_fixed");
      cy.visit(`${url}?status=not_fixed&severity=minor`);
      cy.contains(/no bug matches/i).should("be.visible");
      field("Status").find("option:selected").should("have.text", "not fixed yet");
    });
  });

  it("shows an error with Retry when the list cannot load", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Still here" });
      let calls = 0;
      cy.intercept("GET", `/api/projects/${project.id}/bugs*`, (req) => {
        calls += 1;
        if (calls === 1) req.reply(unavailable);
        else req.continue();
      });
      cy.visit(url);
      button("Retry").click();
      row("Still here").should("be.visible");
    });
  });
});

describe("new bug", () => {
  it("comes from a failed result with the report already written, and the run shows it", () => {
    withFailedCase((project, run, formUrl) => {
      cy.visit(`/projects/${project.id}/runs/${run.id}`);
      cy.get('main ol[aria-label="Cases in this run"] button').first().click(); // a finished run opens at its pass rate
      cy.contains("main a", "Create bug").click();
      cy.location().should((l) => { expect(l.pathname + l.search).to.equal(formUrl); });
      cy.contains("main a", "Pay with a saved card").should("have.attr", "href").and("contain", `/runs/${run.id}`);
      field("Title").should("have.value", "Pay with a saved card");
      field("Steps to reproduce").should("have.value", "Before: One card is saved\n1. Open the cart\n2. Press Pay");
      field("Expected").should("have.value", "The order is paid once");
      field("Actual").should("have.value", "Step 2: no receipt");
      field("Severity").select("critical");
      button("Create bug").click();
      cy.location("pathname").should("match", /\/bugs\/[0-9a-f-]{36}$/);
      status("open");
      bugs(project.id).then(({ items }) => {
        expect(items).to.have.length(1);
        expect(items[0]).to.include({ runCaseId: run.cases[0]!.id, severity: "critical", actual: "Step 2: no receipt" });
      });
      cy.visit(`/projects/${project.id}/runs/${run.id}`);
      cy.get('main ol[aria-label="Cases in this run"] button').first().click(); // a finished run opens at its pass rate
      cy.contains("main a", "BUG-1").should("be.visible");
    });
  });

  it("keeps the text and says why when the result is not a failure any more", () => {
    withFailedCase((project, run, formUrl) => {
      cy.visit(formUrl);
      field("Title").should("have.value", "Pay with a saved card").type(" again");
      api("PATCH", `/projects/${project.id}/runs/${run.id}/cases/${run.cases[0]!.id}`, { result: "pass", version: 1 });
      button("Create bug").click();
      expectAnnounced(/no longer failed/i);
      field("Title").should("have.value", "Pay with a saved card again");
      bugs(project.id).its("total").should("eq", 0);
    });
  });

  it("puts each error under its field and the cursor in the first one, without calling the API", () => {
    withProject((project, url) => {
      cy.intercept("POST", `/api/projects/${project.id}/bugs`, cy.spy().as("create"));
      cy.visit(`${url}/new`);
      button("Create bug").click();
      for (const label of ["Title", "Steps to reproduce", "Expected", "Actual"]) expectFieldError(label, /./);
      field("Title").should("have.focus");
      cy.get("@create").should("not.have.been.called");
    });
  });

  it("a double click makes one bug", () => {
    withProject((project, url) => {
      cy.visit(`${url}/new`);
      fillBug("Only once");
      button("Create bug").dblclick();
      status("open");
      bugs(project.id).its("total").should("eq", 1);
    });
  });

  // The API got the report, but the answer was lost on the way. Trying again must not file it twice, nor lose the edit.
  it("trying again after a lost answer gives one bug, with the text as it is now", () => {
    withProject((project, url) => {
      cy.visit(`${url}/new`);
      fillBug("Lost");
      let calls = 0;
      cy.intercept("POST", `/api/projects/${project.id}/bugs`, (req) => {
        calls += 1;
        if (calls === 1) req.continue((res) => { res.send(unavailable.statusCode, unavailable.body); });
        else req.continue();
      });
      button("Create bug").click();
      expectAnnounced(/try again/i);
      field("Title").should("have.value", "Lost").type(" and found");
      button("Create bug").click();
      status("open");
      field("Title").should("have.value", "Lost and found");
      bugs(project.id).then(({ items }) => { expect(items.map((b) => b.title)).to.deep.equal(["Lost and found"]); });
    });
  });

  it("keeps what is typed while the report is on its way", () => {
    withProject((project, url) => {
      cy.visit(`${url}/new`);
      fillBug("Paid");
      cy.intercept("POST", `/api/projects/${project.id}/bugs`, (req) => { req.on("response", (res) => { res.setDelay(1500); }); });
      button("Create bug").click();
      field("Title").type(" twice");
      status("open");
      field("Title").should("have.value", "Paid twice");
      bugs(project.id).then(({ items }) => { expect(items.map((b) => b.title)).to.deep.equal(["Paid twice"]); });
    });
  });

  // The report is filed all the same, so somebody who left has to hear about it.
  it("says so when a report was filed after leaving the page", () => {
    withProject((project, url) => {
      cy.visit(`${url}/new`);
      fillBug("Late");
      cy.intercept("POST", `/api/projects/${project.id}/bugs`, (req) => { req.on("response", (res) => { res.setDelay(2000); }); });
      button("Create bug").click();
      cy.contains("nav a", "Runs").click();
      cy.get("dialog[open]").within(() => button("Discard").click());
      expectAnnounced(/bug created/i);
      cy.location("pathname").should("eq", `/projects/${project.id}/runs`);
    });
  });

  it("asks before leaving with a report half written", () => {
    withProject((_project, url) => {
      cy.visit(`${url}/new`);
      field("Title").type("Half");
      cy.contains("nav a", "Runs").click();
      cy.get("dialog[open]").within(() => button("Keep editing").click());
      field("Title").should("have.value", "Half");
    });
  });
});

describe("one bug", () => {
  it("offers the next steps all the way to closed, one step back, and Reopen", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Paid twice" }).then((bug) => {
        cy.visit(`${url}/${bug.id}`);
        const offers = (labels: string[]) =>
          cy.get('main [role="group"][aria-label="Move the bug"] button').should(($b) => {
            expect([...$b].map((b) => b.textContent.trim())).to.have.members(labels);
          });
        status("open");
        offers(["Start work"]);
        button("Start work").click();
        status("in progress");
        expectAnnounced(/in progress/i);
        cy.focused().should("exist").and("not.match", "body");
        offers(["Mark fixed", "Back to open"]);
        button("Mark fixed").click();
        status("fixed");
        offers(["Verify", "Reopen", "Back to in progress"]);
        button("Reopen").click();
        status("reopened");
        offers(["Start work", "Back to fixed"]);
        button("Start work").click();
        button("Mark fixed").click();
        button("Verify").click();
        status("verified");
        offers(["Close", "Reopen", "Back to fixed"]);
        button("Close").click();
        status("closed");
        offers(["Reopen", "Back to verified"]);
        cy.focused().should("have.attr", "data-status"); // not on Reopen: a second Enter must not undo the closing
        button("Back to verified").click();
        status("verified");
        button("Back to fixed").click();
        button("Back to in progress").click();
        button("Back to open").click();
        status("open");
        offers(["Start work"]);
      });
    });
  });

  it("the message after a move has Undo, which goes back to exactly where the bug was", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Wrong button" }).then((bug) => {
        for (const to of ["in_progress", "fixed", "verified", "closed"] as const) move(project.id, bug.id, to);
        cy.visit(`${url}/${bug.id}`);
        field("Actual").type(" at all");
        button("Reopen").click();
        status("reopened");
        cy.contains('[aria-live="polite"]', "Moved to reopened").contains("button", "Undo").click();
        status("closed");
        expectAnnounced("Back to closed");
        cy.get('[aria-live="polite"]').contains("button", "Undo").should("not.exist");
        cy.focused().should("exist").and("not.match", "body");
        field("Actual").should("have.value", "It does not at all");
      });
    });
  });

  it("Undo does not take back what a colleague did in between, and is gone on another page", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Shared" }).then((bug) => {
        for (const to of ["in_progress", "fixed"] as const) move(project.id, bug.id, to);
        cy.visit(`${url}/${bug.id}`);
        button("Verify").click();
        status("verified").then(() => { move(project.id, bug.id, "reopened"); });
        cy.get('[aria-live="polite"]').contains("button", "Undo").click();
        expectAnnounced(/already.*reopened/i);
        status("reopened");
        button("Start work").click();
        cy.get('[aria-live="polite"]').contains("button", "Undo").should("be.visible");
        cy.contains("nav a", "Bugs").click();
        cy.contains("main h1", "Bugs").should("be.visible");
        cy.contains("button", "Undo").should("not.exist");
      });
    });
  });

  it("shows where the bug is when somebody moved it first, and keeps what was typed", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Shared" }).then((bug) => {
        cy.visit(`${url}/${bug.id}`);
        field("Actual").type(" at all");
        move(project.id, bug.id, "in_progress");
        move(project.id, bug.id, "fixed");
        button("Start work").click();
        expectAnnounced(/already.*fixed/i);
        status("fixed");
        button("Verify").should("be.visible");
        field("Actual").should("have.value", "It does not at all");
      });
    });
  });

  it("saves edits, and a status change does not throw away unsaved text", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Edit me" }).then((bug) => {
        cy.visit(`${url}/${bug.id}`);
        field("Title").type(" please");
        button("Start work").click();
        status("in progress");
        field("Title").should("have.value", "Edit me please");
        field("Severity").select("minor");
        button("Save").click();
        expectAnnounced(/saved/i);
        api<S["Bug"]>("GET", `/projects/${project.id}/bugs/${bug.id}`).then((saved) => {
          expect(saved).to.include({ title: "Edit me please", severity: "minor", status: "in_progress" });
        });
      });
    });
  });

  it("keeps what is typed while a save is on its way, and still counts it as unsaved", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Old" }).then((bug) => {
        cy.visit(`${url}/${bug.id}`);
        cy.intercept("PATCH", `/api/projects/${project.id}/bugs/${bug.id}`, (req) => { req.on("response", (res) => { res.setDelay(1500); }); });
        field("Title").type(" plus");
        button("Save").click();
        field("Title").type(" more");
        expectAnnounced(/saved/i);
        field("Title").should("have.value", "Old plus more");
        cy.contains("nav a", "Members").click();
        cy.contains("dialog", "Discard").should("be.visible");
      });
    });
  });

  it("saves only what was changed here, and shows what somebody else changed meanwhile", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Old title" }).then((bug) => {
        cy.visit(`${url}/${bug.id}`);
        field("Actual").type(" at all");
        api("PATCH", `/projects/${project.id}/bugs/${bug.id}`, { title: "Better title" });
        move(project.id, bug.id, "in_progress");
        button("Save").click();
        expectAnnounced(/saved/i);
        field("Title").should("have.value", "Better title");
        status("in progress");
        button("Mark fixed").should("be.visible");
        api<S["Bug"]>("GET", `/projects/${project.id}/bugs/${bug.id}`).then((saved) => {
          expect(saved).to.include({ title: "Better title", actual: "It does not at all" });
        });
      });
    });
  });

  it("deleting a bug that somebody else deleted first ends in the list as well", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Gone" }).then((bug) => {
        cy.visit(`${url}/${bug.id}`);
        button("Delete").click();
        api("DELETE", `/projects/${project.id}/bugs/${bug.id}`);
        cy.get("dialog[open]").within(() => button("Delete").click());
        cy.location("pathname").should("eq", url);
        cy.contains("No bugs yet").should("be.visible");
      });
    });
  });

  it("deletes after a confirmation", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Not a bug" }).then((bug) => {
        cy.visit(`${url}/${bug.id}`);
        button("Delete").click();
        cy.get("dialog[open]").should("contain.text", "Not a bug").within(() => button("Cancel").click());
        button("Delete").should("have.focus").click();
        cy.get("dialog[open]").within(() => button("Delete").click());
        cy.location("pathname").should("eq", url);
        cy.contains("No bugs yet").should("be.visible");
        expectAnnounced(/deleted/i);
      });
    });
  });

  it("a bug that does not exist says so, with a way back", () => {
    withProject((_project, url) => {
      for (const id of [crypto.randomUUID(), "not-a-uuid"]) {
        cy.visit(`${url}/${id}`);
        cy.contains("main", /not found/i).should("be.visible");
        cy.contains("main a", /bugs/i).should("have.attr", "href", url);
      }
    });
  });
});

describe("bugs at every width", () => {
  it("has no sideways scroll and no serious axe finding: list, form with errors, one bug, dialog", () => {
    withProject((project, url) => {
      newBug(project.id, { title: "Unbroken".repeat(20), actual: "ก".repeat(300) }).then((bug) => {
        cy.visit(url);
        row("Unbroken").should("be.visible");
        checkEveryWidth();
        cy.visit(`${url}/new`);
        button("Create bug").click();
        expectFieldError("Title", /./);
        checkEveryWidth();
        cy.visit(`${url}/${bug.id}`);
        status("open");
        checkEveryWidth();
        button("Delete").click();
        cy.get("dialog[open]").should("be.visible");
        checkEveryWidth();
      });
    });
  });
});
