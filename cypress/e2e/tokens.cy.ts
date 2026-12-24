// AC11 in the browser: the section "API tokens" on the members page (docs/pages.md, Screen: projects).
import { api, button, checkEveryWidth, expectAnnounced, expectFieldError, field, newProject, signup, type S } from "../support/e2e.ts";

const dialog = () => cy.get("dialog[open]");
const section = () => cy.contains("section", "API tokens");
const row = (name: string) => section().contains("tbody tr", name);

function onMembersPage(test: (project: S["Project"], url: string) => void) {
  signup("Nok Owner");
  newProject().then((project) => {
    const url = `/projects/${project.id}/members`;
    cy.visit(url);
    test(project, url);
  });
}

function create(name: string, scope: "Read" | "Read and write") {
  section().within(() => {
    field("Token name").clear().type(name);
    cy.contains("label", new RegExp(`^${scope}$`)).click();
    button("Create token").click();
  });
}

/** What a program sees: only the token, no cookie. */
const asProgram = (token: string, path: string) =>
  cy.window().then((win) => win.fetch(`/api${path}`, { headers: { Authorization: `Bearer ${token}` }, credentials: "omit" })).its("status");

describe("API tokens on the members page", () => {
  it("the owner creates one, copies it from a dialog that shows it once, and revokes it", () => {
    onMembersPage((project, url) => {
      section().should("contain.text", "No tokens yet").find('a[href="/docs#api-tokens"]').should("be.visible");
      cy.window().then((win) => { cy.stub(win.navigator.clipboard, "writeText").as("copied").resolves(); });
      create("Claude Code", "Read and write");
      dialog().should("contain.text", "Copy the token now").and("contain.text", "It is shown this once");
      dialog().find("input[readonly]").should("have.focus").invoke("val").then((value) => {
        const token = String(value);
        expect(token).to.match(/^td_[\w-]{43}$/);
        dialog().within(() => button("Copy").click());
        cy.get("@copied").should("have.been.calledOnceWith", token);
        dialog().contains('[aria-live="polite"]', "Copied").should("be.visible");
        asProgram(token, `/projects/${project.id}/cases`).should("equal", 200);
        dialog().within(() => button("Done").click());
        dialog().should("not.exist");
        cy.get("body").should("not.contain.text", token);
        row("Claude Code").should("contain.text", "Read and write").and("contain.text", token.slice(0, 9)).and("contain.text", "Nok Owner").and("contain.text", "Never");

        cy.visit(url);
        row("Claude Code").should("not.contain.text", "Never"); // it was used just now
        cy.get("body").should("not.contain.text", token);
        button("Revoke Claude Code").click();
        dialog().should("contain.text", "Claude Code").and("contain.text", "stop at once").within(() => {
          button("Cancel").should("have.focus").click();
        });
        button("Revoke Claude Code").should("have.focus").click();
        dialog().within(() => button("Revoke").click());
        expectAnnounced("Revoked Claude Code");
        section().should("contain.text", "No tokens yet");
        cy.contains("h2", "API tokens").should("have.focus"); // the button is gone with its row
        asProgram(token, `/projects/${project.id}/cases`).should("equal", 401);
      });
    });
  });

  it("Read is chosen until somebody asks for more, and a name is needed", () => {
    onMembersPage((project) => {
      section().find('input[type="radio"]:checked').should("have.length", 1).parents("label").should("contain.text", "Read").and("not.contain.text", "write");
      section().within(() => button("Create token").click());
      expectFieldError("Token name", "Name is required");
      field("Token name").should("have.focus").type("Reports{enter}");
      dialog().should("contain.text", "read").within(() => button("Done").click());
      row("Reports").should("contain.text", "Read").and("not.contain.text", "write");
      field("Token name").should("have.value", "");
      api<S["ApiToken"][]>("GET", `/projects/${project.id}/tokens`).then(([made]) => expect(made).to.include({ name: "Reports", scope: "read" }));
    });
  });

  it("a double click on Create makes one", () => {
    onMembersPage((project) => {
      cy.intercept("POST", "/api/projects/*/tokens", (req) => { req.on("response", (res) => { res.setDelay(400); }); });
      section().within(() => {
        field("Token name").type("Once");
        button("Create token").dblclick();
      });
      dialog().should("contain.text", "Copy the token now");
      api<unknown[]>("GET", `/projects/${project.id}/tokens`).should("have.length", 1);
    });
  });

  it("copying that the browser refuses says so, and the value stays to be copied by hand", () => {
    onMembersPage(() => {
      cy.window().then((win) => { cy.stub(win.navigator.clipboard, "writeText").rejects(new Error("denied")); });
      create("CI", "Read");
      dialog().within(() => button("Copy").click());
      dialog().find('[aria-live="polite"]').should("contain.text", "Could not copy");
      dialog().find("input[readonly]").should("have.focus").then(([input]) => {
        const { selectionStart, selectionEnd, value } = input as HTMLInputElement;
        expect([selectionStart, selectionEnd]).to.deep.equal([0, value.length]);
      });
    });
  });

  it("the dialog has the commands for the assistant one picks, the same as in the docs, and forgets them with the token", () => {
    onMembersPage(() => {
      section().find('a[href="/docs/ai"]').should("be.visible");
      cy.window().then((win) => { cy.stub(win.navigator.clipboard, "writeText").as("copied").resolves(); });
      create("My assistant", "Read and write");
      dialog().find("input[readonly]").invoke("val").then((value) => {
        const token = String(value);
        const shown: Record<string, string[]> = {};
        dialog().find('input[name="assistant"]:checked').parent().should("have.text", "Claude Code");
        for (const name of ["Claude Code", "agy", "Another assistant"]) {
          dialog().contains("label", name).click();
          dialog().find("pre").should("have.length.at.least", 1).then(($pre) => { shown[name] = $pre.toArray().map((pre) => pre.textContent!); });
        }
        dialog().contains("label", "agy").click();
        dialog().find("pre").first().parent().within(() => { cy.contains("button", "Copy").click(); });
        cy.get("@copied").should("have.been.calledOnce").its("firstCall.args.0").should("contain", `Bearer ${token}`);
        checkEveryWidth();
        dialog().within(() => button("Done").click());
        dialog().should("not.exist");
        cy.document().then((doc) => { expect(doc.documentElement.outerHTML).not.to.contain(token); });
        cy.request("/connect-ai.md").its("body").then((docs: string) => {
          for (const [name, commands] of Object.entries(shown)) for (const command of commands) {
            const inDocs = command.replaceAll(token, "YOUR_TOKEN").replaceAll(Cypress.config("baseUrl")!, "https://testdesk-five.vercel.app");
            expect(docs, name).to.contain(inDocs);
          }
        });
      });
    });
  });

  it("a list that does not load, and a token that another owner revoked meanwhile", () => {
    onMembersPage((project, url) => {
      section().should("contain.text", "No tokens yet"); // the first load is over, so it does not take the failure below
      api<S["NewApiToken"]>("POST", `/projects/${project.id}/tokens`, { name: "Gone", scope: "read" }).then(({ id }) => {
        cy.intercept({ method: "GET", url: "/api/projects/*/tokens", times: 1 }, { statusCode: 500, body: {} });
        cy.visit(url);
        section().should("contain.text", "Could not load").within(() => button("Retry").click());
        row("Gone").should("be.visible");
        api("DELETE", `/projects/${project.id}/tokens/${id}`);
        button("Revoke Gone").click();
        dialog().within(() => button("Revoke").click());
        dialog().should("not.exist");
        section().should("contain.text", "No tokens yet");
      });
    });
  });

  it("a member sees no tokens, and the page does not ask for them", () => {
    signup("Mint Member").then((member) => {
      signup("Nok Owner");
      newProject().then((project) => {
        api("POST", `/projects/${project.id}/members`, { email: member.email });
        api("POST", "/auth/login", { email: member.email, password: "correct horse battery" });
        const asked = cy.spy().as("asked");
        cy.intercept("/api/projects/*/tokens", asked);
        cy.visit(`/projects/${project.id}/members`);
        cy.contains("td", "Nok Owner").should("be.visible");
        cy.contains("API tokens").should("not.exist");
        cy.get("@asked").should("not.have.been.called");
      });
    });
  });

  it("a name with markup is text, and nothing scrolls sideways or fails axe at any width", () => {
    onMembersPage((project, url) => {
      const name = `<img src=x onerror=alert(1)>${"w".repeat(50)}`;
      api("POST", `/projects/${project.id}/tokens`, { name, scope: "write" });
      cy.visit(url);
      row("<img src=x").should("be.visible").find("img").should("not.exist");
      checkEveryWidth();
      for (const width of [320, 768, 1000, 1280, 1440]) {
        cy.viewport(width, 800);
        row("<img src=x").contains("b", "<img src=x").parent().invoke("width").should("be.greaterThan", 130); // else it reads one letter a line
      }
      create("Second", "Read and write");
      dialog().should("contain.text", "Copy the token now");
      checkEveryWidth();
    });
  });
});
