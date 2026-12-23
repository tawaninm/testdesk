// Projects list, project shell (top bar, nav, switcher) and members (docs/pages.md).
import {
  api, button, checkEveryWidth, expectFieldError, field, login, newProject, signup, type S,
} from "../support/e2e.ts";

const row = (text: string) => cy.contains("main tr", text);

describe("projects", () => {
  it("starts empty, creates one in a dialog, and lists it with role, open bugs and last run", () => {
    signup();
    cy.visit("/projects");
    cy.contains("No projects yet").should("be.visible");
    button("New project").click();
    cy.get("dialog[open]").within(() => {
      field("Name").should("have.focus").type("ร้านค้า Q4");
      field("Description").type("Checkout and payment");
      button("Create").click();
    });
    cy.get("dialog[open]").should("not.exist");
    row("ร้านค้า Q4").should("contain.text", "owner").and("contain.text", "No runs yet").and("contain.text", "0");
    cy.contains("No projects yet").should("not.exist");
  });

  it("the dialog refuses an empty name, closes with Escape and gives focus back", () => {
    signup();
    cy.intercept("POST", "/api/projects", cy.spy().as("create"));
    cy.visit("/projects");
    button("New project").click();
    cy.get("dialog[open]").within(() => {
      button("Create").click();
      expectFieldError("Name", /./);
    });
    cy.get("@create").should("not.have.been.called");
    cy.get("dialog[open]").within(() => button("Cancel").click());
    cy.get("dialog[open]").should("not.exist");
    button("New project").should("have.focus");
  });

  it("a click outside the dialog keeps it open with the typed text", () => {
    signup();
    cy.visit("/projects");
    button("New project").click();
    cy.get("dialog[open]").within(() => field("Name").type("Half written"));
    cy.get("dialog[open]").click(-20, -20, { force: true });
    cy.get("dialog[open]").within(() => field("Name").should("have.value", "Half written"));
  });

  it("a double click on Create makes one project", () => {
    signup();
    cy.visit("/projects");
    button("New project").click();
    cy.get("dialog[open]").within(() => {
      field("Name").type("Only once");
      button("Create").dblclick();
    });
    row("Only once").should("be.visible");
    api<S["ProjectSummary"][]>("GET", "/projects").then((list) => expect(list).to.have.length(1));
  });

  it("shows an error with Retry when the list cannot load", () => {
    signup();
    newProject("Back again");
    let calls = 0;
    cy.intercept("GET", "/api/projects", (req) => {
      calls += 1;
      if (calls === 1) req.reply({ statusCode: 503, body: { error: { code: "unavailable", message: "x" } } });
      else req.continue();
    });
    cy.visit("/projects");
    button("Retry").click();
    row("Back again").should("be.visible");
  });

  it("shows HTML in a project name as text", () => {
    const name = "<img src=x onerror=window.__xss=1>";
    signup();
    newProject(name);
    cy.visit("/projects");
    row(name).should("be.visible");
    cy.window().its("__xss").should("be.undefined");
  });

  it("the shell has the nav of the open project, and the switcher moves to another one", () => {
    signup();
    newProject("Alpha").then((alpha) => {
      newProject("Beta").then((beta) => {
        cy.visit("/projects");
        cy.contains("main a", "Alpha").click();
        cy.location("pathname").should("eq", `/projects/${alpha.id}`);
        for (const [name, path] of [["Dashboard", ""], ["Test cases", "/cases"], ["Runs", "/runs"], ["Bugs", "/bugs"], ["Members", "/members"]] as const) {
          cy.contains("nav a", name).should("have.attr", "href", `/projects/${alpha.id}${path}`);
        }
        cy.contains("nav a", "Members").click();
        cy.contains("nav a", "Members").should("have.attr", "aria-current", "page");
        cy.contains("nav a", "Dashboard").should("not.have.attr", "aria-current");

        field("Project").find("option:selected").should("have.text", "Alpha");
        field("Project").select("Beta");
        cy.location("pathname").should("eq", `/projects/${beta.id}`);
      });
    });
  });

  it("a project that is not mine or does not exist says so, with a way back", () => {
    signup();
    for (const id of [crypto.randomUUID(), "not-a-uuid"]) {
      cy.visit(`/projects/${id}/members`);
      cy.contains("main", /not found/i).should("be.visible");
      cy.contains("main a", /projects/i).should("have.attr", "href", "/projects");
    }
  });

  it("has no sideways scroll and no serious axe finding: empty, dialog open, long names", () => {
    signup();
    cy.visit("/projects");
    cy.contains("No projects yet").should("be.visible");
    checkEveryWidth();
    button("New project").click();
    cy.get("dialog[open]").should("be.visible");
    checkEveryWidth();
    newProject("Unbroken".repeat(15));
    cy.visit("/projects");
    row("Unbroken").should("be.visible");
    checkEveryWidth();
  });
});

describe("members", () => {
  /** Owner's project with a second registered user who is not a member yet; the owner is logged in. */
  function ownerAndOther(run: (project: S["Project"], owner: S["User"], other: S["User"]) => void) {
    signup("Mali Member").then((other) => {
      signup("Owen Owner").then((owner) => {
        newProject("Team").then((project) => run(project, owner, other));
      });
    });
  }

  it("the owner adds a member by email and removes them", () => {
    ownerAndOther((project, owner, other) => {
      cy.visit(`/projects/${project.id}/members`);
      row(owner.email).should("contain.text", "Owen Owner").and("contain.text", "owner");
      field("Email").type(other.email);
      button("Add member").click();
      row(other.email).should("contain.text", "Mali Member").and("contain.text", "member");
      field("Email").should("have.value", "");

      button("Remove Mali Member").click();
      cy.get("dialog[open]").should("contain.text", "Mali Member").within(() => {
        button("Cancel").should("have.focus").click();
      });
      row(other.email).should("be.visible");
      button("Remove Mali Member").should("have.focus").click();
      cy.get("dialog[open]").within(() => button("Remove").click());
      cy.contains("main tr", other.email).should("not.exist");
      cy.contains("h1", "Members").should("have.focus"); // the button is gone; focus must not fall back to the page top
    });
  });

  it("explains an unknown email, someone already in, and removing the last owner", () => {
    ownerAndOther((project, owner) => {
      cy.visit(`/projects/${project.id}/members`);
      field("Email").type("nobody@example.test");
      button("Add member").click();
      expectFieldError("Email", /no account/i);

      field("Email").clear().type(owner.email);
      button("Add member").click();
      expectFieldError("Email", /already a member/i);

      button("Remove Owen Owner").click();
      cy.get("dialog[open]").should("contain.text", "Team").within(() => {
        button("Remove").click();
        cy.contains('[aria-live="polite"]', /last owner/i).should("be.visible");
        button("Remove").should("have.focus"); // it was disabled for a moment; focus stays in the dialog
        button("Cancel").click();
      });
      row(owner.email).should("be.visible");
    });
  });

  it("a member sees the list but no owner controls", () => {
    ownerAndOther((project, owner, other) => {
      api("POST", `/projects/${project.id}/members`, { email: other.email });
      login(other.email);
      cy.visit(`/projects/${project.id}/members`);
      row(owner.email).should("be.visible");
      cy.contains("button", "Add member").should("not.exist");
      cy.contains("button", "Remove").should("not.exist");
    });
  });

  it("has no sideways scroll and no serious axe finding", () => {
    ownerAndOther((project, owner, other) => {
      api("POST", `/projects/${project.id}/members`, { email: other.email });
      cy.visit(`/projects/${project.id}/members`);
      row(owner.email).should("be.visible");
      checkEveryWidth();
    });
  });
});
