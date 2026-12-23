// Test cases: list, filters, paging, editor, delete, export (docs/pages.md, Screen: cases; AC3).
import {
  api, button, checkEveryWidth, expectAnnounced, expectFieldError, field, newProject, signup, type S,
} from "../support/e2e.ts";

const row = (text: string) => cy.contains("main tr", text);
const step = (n: number) => cy.contains("fieldset", `Step ${n}`);
const announcedSaved = () => expectAnnounced(/saved/i);

/** Logged-in user with a fresh project. */
function withProject(run: (project: S["Project"], casesUrl: string) => void) {
  signup();
  newProject("Checkout").then((project) => run(project, `/projects/${project.id}/cases`));
}

function newCase(projectId: string, input: Partial<S["TestCaseInput"]> & { title: string }) {
  return api<S["TestCase"]>("POST", `/projects/${projectId}/cases`, {
    steps: [{ action: "Open the cart", expected: "Items are listed" }],
    expectedResult: "The order is placed",
    priority: "medium",
    ...input,
  });
}

function fillCase(title: string) {
  field("Title").type(title);
  step(1).within(() => {
    field("Action").type("Open the cart");
    field("Expected").type("Items are listed");
  });
  field("Expected result").type("The order is placed");
}

describe("case list", () => {
  it("starts empty and leads to the first case", () => {
    withProject((_project, url) => {
      cy.visit(url);
      cy.contains("No test cases yet").should("be.visible");
      cy.contains("main a", "New case").click();
      cy.location("pathname").should("eq", `${url}/new`);
    });
  });

  it("filters by title and tag, keeps the filters when coming back, and says when nothing matches", () => {
    withProject((project, url) => {
      newCase(project.id, { title: "จ่ายเงินด้วยบัตร", tags: ["payment"], priority: "critical" });
      newCase(project.id, { title: "Pay with a wallet", tags: ["payment", "wallet"] });
      newCase(project.id, { title: "Search by brand", tags: ["search"] });
      cy.visit(url);
      row("จ่ายเงินด้วยบัตร").should("contain.text", "critical").and("contain.text", "payment");
      cy.get("main tbody tr").should("have.length", 3);

      field("Search title or ID").type("pay");
      cy.get("main tbody tr").should("have.length", 1);
      field("Search title or ID").clear();
      field("Tag").type("payment");
      cy.get("main tbody tr").should("have.length", 2);
      cy.location("search").should("contain", "tag=payment");

      cy.contains("main a", "Pay with a wallet").click();
      field("Title").should("have.value", "Pay with a wallet");
      cy.go("back");
      field("Tag").should("have.value", "payment");
      cy.get("main tbody tr").should("have.length", 2);

      field("Search title or ID").type("nothing like this");
      cy.contains(/no case matches/i).should("be.visible");
      button("Clear filters").click();
      cy.get("main tbody tr").should("have.length", 3);
      field("Search title or ID").should("have.value", "");
    });
  });

  it("shows 50 per page", () => {
    withProject((project, url) => {
      for (let i = 1; i <= 51; i++) newCase(project.id, { title: `Case number ${i}.` });
      cy.visit(url);
      cy.get("main tbody tr").should("have.length", 50);
      cy.contains("main", "Page 1 of 2").should("be.visible");
      button("Previous").should("be.disabled");
      button("Next").click();
      cy.get("main tbody tr").should("have.length", 1);
      row("Case number 1.").should("be.visible"); // newest first
      cy.location("search").should("contain", "page=2");
      button("Next").should("be.disabled");
      // A filter typed on page 2 must not ask for page 2 of a one-page result
      field("Search title or ID").type("number 7.");
      row("Case number 7.").should("be.visible");
    });
  });

  it("starts a run with the selected cases", () => {
    withProject((project, url) => {
      newCase(project.id, { title: "First" }).then((first) => {
        newCase(project.id, { title: "Second" }).then((second) => {
          newCase(project.id, { title: "Third" });
          cy.visit(url);
          row("Third").should("be.visible");
          cy.contains("button", /^\s*Start run/).should("not.exist");
          cy.get('input[type="checkbox"][aria-label="Select First"]').check();
          cy.get('input[type="checkbox"][aria-label="Select Second"]').check();
          button("Start run with 2 selected").click();
          cy.location("pathname").should("eq", `/projects/${project.id}/runs/new`);
          cy.location("search").then((search) => {
            const ids = new URLSearchParams(search).get("cases")?.split(",").sort();
            expect(ids).to.deep.equal([first.id, second.id].sort());
          });
        });
      });
    });
  });

  it("exports the filtered list as CSV", () => {
    withProject((project, url) => {
      newCase(project.id, { title: "Refund in full", tags: ["refund"] });
      newCase(project.id, { title: "Something else" });
      cy.visit(`${url}?tag=refund`);
      cy.get("main tbody tr").should("have.length", 1);
      cy.contains("main a", "Export CSV").should("have.attr", "href").then((href) => {
        cy.request(String(href)).then((res) => {
          expect(res.headers["content-type"]).to.contain("text/csv");
          expect(res.body).to.contain("Refund in full").and.not.to.contain("Something else");
        });
      });
    });
  });

  it("shows an error with Retry when the list cannot load", () => {
    withProject((project, url) => {
      newCase(project.id, { title: "Still here" });
      let calls = 0;
      cy.intercept("GET", `/api/projects/${project.id}/cases*`, (req) => {
        calls += 1;
        if (calls === 1) req.reply({ statusCode: 503, body: { error: { code: "unavailable", message: "x" } } });
        else req.continue();
      });
      cy.visit(url);
      button("Retry").click();
      row("Still here").should("be.visible");
    });
  });
});

describe("case editor", () => {
  it("creates a case with ordered steps and clean tags, then opens it", () => {
    withProject((project, url) => {
      cy.visit(`${url}/new`);
      field("Priority").find("option:selected").should("have.text", "medium");
      fillCase("Pay with a saved card");
      field("Preconditions").type("One card is saved");
      field("Priority").select("high");
      field("Tags").type("payment, card , payment,");
      button("Add step").click();
      step(2).within(() => {
        field("Action").should("have.focus").type("Press Pay");
        field("Expected").type("The receipt opens");
      });
      button("Save").click();
      announcedSaved();
      cy.location("pathname").should("match", new RegExp(`^${url}/[0-9a-f-]{36}$`));
      field("Title").should("have.value", "Pay with a saved card");

      api<{ items: S["TestCase"][] }>("GET", `/projects/${project.id}/cases`).then(({ items }) => {
        expect(items).to.have.length(1);
        expect(items[0]).to.deep.include({
          title: "Pay with a saved card", preconditions: "One card is saved", priority: "high",
          expectedResult: "The order is placed", tags: ["payment", "card"],
          steps: [{ action: "Open the cart", expected: "Items are listed" }, { action: "Press Pay", expected: "The receipt opens" }],
        });
      });
    });
  });

  it("moves and removes steps with buttons, and the focus stays on the step", () => {
    withProject((project, url) => {
      const steps = ["One", "Two", "Three"].map((action) => ({ action, expected: "" }));
      newCase(project.id, { title: "Order matters", steps }).then((tc) => {
        cy.visit(`${url}/${tc.id}`);
        cy.get('button[aria-label="Move step 1 up"]').should("be.disabled");
        cy.get('button[aria-label="Move step 3 down"]').should("be.disabled");
        cy.get('button[aria-label="Move step 3 up"]').click();
        cy.focused().should("have.attr", "aria-label", "Move step 2 up"); // it is step 2 now
        step(2).within(() => field("Action").should("have.value", "Three"));
        cy.get('button[aria-label="Remove step 1"]').click();
        step(1).within(() => field("Action").should("have.value", "Three"));
        cy.focused().should("exist").and("not.match", "body");
        cy.get('button[aria-label="Remove step 2"]').click();
        cy.get('button[aria-label="Remove step 1"]').should("be.disabled"); // a case needs one step
        button("Save").click();
        announcedSaved();
        api<S["TestCase"]>("GET", `/projects/${project.id}/cases/${tc.id}`).then((saved) => {
          expect(saved.steps.map((s) => s.action)).to.deep.equal(["Three"]);
        });
      });
    });
  });

  it("puts each error under its field and the cursor in the first one, without calling the API", () => {
    withProject((project, url) => {
      cy.intercept("POST", `/api/projects/${project.id}/cases`, cy.spy().as("create"));
      cy.visit(`${url}/new`);
      button("Save").click();
      expectFieldError("Title", /./);
      field("Title").should("have.focus");
      step(1).within(() => expectFieldError("Action", /./));
      expectFieldError("Expected result", /./);
      cy.get("@create").should("not.have.been.called");
    });
  });

  it("a double click on Save makes one case", () => {
    withProject((project, url) => {
      cy.visit(`${url}/new`);
      fillCase("Only once");
      button("Save").dblclick();
      announcedSaved();
      api<{ total: number }>("GET", `/projects/${project.id}/cases`).its("total").should("eq", 1);
    });
  });

  it("allows a title that is taken, with a warning under it", () => {
    withProject((project, url) => {
      newCase(project.id, { title: "Same name" });
      cy.visit(`${url}/new`);
      fillCase("Same name");
      button("Save").click();
      announcedSaved();
      cy.contains("Another case has this title").should("be.visible");
      field("Title").should("not.have.attr", "aria-invalid", "true");
    });
  });

  it("keeps what was typed when saving fails", () => {
    withProject((project, url) => {
      cy.visit(`${url}/new`);
      fillCase("Typed for ten minutes");
      cy.intercept("POST", `/api/projects/${project.id}/cases`, { statusCode: 503, body: { error: { code: "unavailable", message: "x" } } });
      button("Save").click();
      expectAnnounced(/try again/i);
      field("Title").should("have.value", "Typed for ten minutes");
      button("Save").should("be.enabled");
    });
  });

  // A cold database can take seconds to answer, and the fields stay open meanwhile.
  it("keeps what is typed while a save is on its way, and still counts it as unsaved", () => {
    withProject((project, url) => {
      newCase(project.id, { title: "Old" }).then((tc) => {
        cy.visit(`${url}/${tc.id}`);
        cy.intercept("PATCH", `/api/projects/${project.id}/cases/${tc.id}`, (req) => { req.on("response", (res) => { res.setDelay(1500); }); });
        field("Title").should("have.value", "Old").type(" plus");
        button("Save").click();
        field("Title").type(" more");
        announcedSaved();
        field("Title").should("have.value", "Old plus more");
        cy.contains("nav a", "Members").click();
        cy.contains("dialog", "Discard").should("be.visible");
      });
    });
  });

  it("keeps what is typed while a new case is being created", () => {
    withProject((project, url) => {
      cy.visit(`${url}/new`);
      fillCase("Slow");
      cy.intercept("POST", `/api/projects/${project.id}/cases`, (req) => { req.on("response", (res) => { res.setDelay(1500); }); });
      button("Save").click();
      field("Title").type(" start");
      announcedSaved();
      cy.location("pathname").should("match", /\/cases\/[0-9a-f-]{36}$/);
      field("Title").should("have.value", "Slow start");
    });
  });

  it("does not pull you back when you leave while a new case is being created", () => {
    withProject((project, url) => {
      cy.visit(`${url}/new`);
      fillCase("Left early");
      cy.intercept("POST", `/api/projects/${project.id}/cases`, (req) => { req.on("response", (res) => { res.setDelay(2000); }); }).as("create");
      button("Save").click();
      cy.contains("nav a", "Members").click();
      cy.contains("dialog button", "Discard").click();
      cy.location("pathname").should("eq", `/projects/${project.id}/members`);
      cy.wait("@create");
      cy.wait(500); // time for a wrong redirect to happen
      cy.location("pathname").should("eq", `/projects/${project.id}/members`);
    });
  });

  it("asks before leaving with unsaved changes, and does not ask without them", () => {
    withProject((project, url) => {
      newCase(project.id, { title: "Half done" }).then((tc) => {
        cy.visit(url);
        cy.contains("main a", "Half done").click();
        field("Title").type(" and changed");
        cy.contains("nav a", "Runs").click();
        cy.get("dialog[open]").within(() => button("Keep editing").click());
        cy.location("pathname").should("eq", `${url}/${tc.id}`);
        field("Title").should("have.value", "Half done and changed");
        button("Cancel").click();
        cy.get("dialog[open]").within(() => button("Discard").click());
        cy.location("pathname").should("eq", url);

        cy.contains("main a", "Half done").click();
        field("Title").should("have.value", "Half done");
        button("Cancel").click();
        cy.location("pathname").should("eq", url);
      });
    });
  });

  it("saves only what was changed here, and shows what somebody else changed meanwhile", () => {
    withProject((project, url) => {
      newCase(project.id, { title: "Old title" }).then((tc) => {
        cy.visit(`${url}/${tc.id}`);
        field("Expected result").type(" once");
        api("PATCH", `/projects/${project.id}/cases/${tc.id}`, { title: "Better title", steps: [{ action: "Press Pay", expected: "Paid" }] });
        button("Save").click();
        announcedSaved();
        field("Title").should("have.value", "Better title");
        api<S["TestCase"]>("GET", `/projects/${project.id}/cases/${tc.id}`).then((saved) => {
          expect(saved).to.include({ title: "Better title", expectedResult: "The order is placed once" });
          expect(saved.steps).to.deep.equal([{ action: "Press Pay", expected: "Paid" }]);
        });
      });
    });
  });

  it("deleting a case that somebody else deleted first ends in the list as well", () => {
    withProject((project, url) => {
      newCase(project.id, { title: "Gone" }).then((tc) => {
        cy.visit(`${url}/${tc.id}`);
        button("Delete").click();
        api("DELETE", `/projects/${project.id}/cases/${tc.id}`);
        cy.get("dialog[open]").within(() => button("Delete").click());
        cy.location("pathname").should("eq", url);
        cy.contains("No test cases yet").should("be.visible");
      });
    });
  });

  it("deletes after a confirmation that says it is for good", () => {
    withProject((project, url) => {
      newCase(project.id, { title: "Old flow" }).then((tc) => {
        cy.visit(`${url}/${tc.id}`);
        button("Delete").click();
        cy.get("dialog[open]").should("contain.text", "cannot be undone").and("not.contain.text", "restore").within(() => button("Cancel").click());
        button("Delete").should("have.focus").click();
        cy.get("dialog[open]").within(() => button("Delete").click());
        cy.location("pathname").should("eq", url);
        cy.contains("No test cases yet").should("be.visible");
        expectAnnounced(/deleted/i);
      });
    });
  });

  it("a case that does not exist says so, with a way back", () => {
    withProject((_project, url) => {
      for (const id of [crypto.randomUUID(), "not-a-uuid"]) {
        cy.visit(`${url}/${id}`);
        cy.contains("main", /not found/i).should("be.visible");
        cy.contains("main a", /test cases/i).should("have.attr", "href", url);
      }
    });
  });

  it("shows HTML in a case as text, in the list and in the editor", () => {
    withProject((project, url) => {
      const html = "<img src=x onerror=window.__xss=1>";
      newCase(project.id, { title: html, tags: [html], steps: [{ action: html, expected: html }] }).then((tc) => {
        cy.visit(url);
        row(html).should("be.visible");
        cy.visit(`${url}/${tc.id}`);
        step(1).within(() => field("Action").should("have.value", html));
        cy.window().its("__xss").should("be.undefined");
      });
    });
  });
});

describe("cases at every width", () => {
  it("has no sideways scroll and no serious axe finding: empty, long list, editor with errors, dialog", () => {
    withProject((project, url) => {
      cy.visit(url);
      cy.contains("No test cases yet").should("be.visible");
      checkEveryWidth();
      newCase(project.id, { title: "Unbroken".repeat(20), tags: ["Tag".repeat(16), "สินค้า", "payment"] }).then((tc) => {
        cy.visit(url);
        row("Unbroken").should("be.visible");
        checkEveryWidth();
        cy.visit(`${url}/${tc.id}`);
        field("Title").clear();
        button("Save").click();
        expectFieldError("Title", /./);
        checkEveryWidth();
        button("Delete").click();
        cy.get("dialog[open]").should("be.visible");
        checkEveryWidth();
      });
    });
  });
});
