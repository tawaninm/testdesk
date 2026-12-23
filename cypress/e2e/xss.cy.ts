// A05: text that other people wrote is shown as text, on every page that shows it (docs/test-plan.md).
import { api, button, newProject, resultButton, signup, type S } from "../support/e2e.ts";

const HTML = `<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>{{ constructor.constructor("window.pwned=1")() }}`;

/** The payload stands on the page letter by letter, and nothing of it became an element or ran. */
function expectText(where = "main") {
  cy.get(where).should(($el) => {
    const shown = $el[0]!.innerText + [...$el.find("input, textarea")].map((f) => (f as HTMLInputElement).value).join("\n");
    expect(shown).to.contain(HTML);
  });
  cy.get('img[src="x"]').should("not.exist");
  cy.window().its("pwned").should("not.exist");
}

describe("text from other people is never HTML", () => {
  it("in projects, members, cases, runs, notes and bugs", () => {
    signup(HTML.slice(0, 80)).then((user) => {
      newProject(HTML.slice(0, 120));
      newProject("Target").then((project) => {
        const base = `/projects/${project.id}`;
        const step = { action: HTML, expected: HTML };
        api<S["TestCase"]>("POST", `${base}/cases`, {
          title: HTML, preconditions: HTML, steps: [step], expectedResult: HTML, priority: "high", tags: ["<b>tag</b>"],
        }).then((tc) => {
          api<S["RunDetail"]>("POST", `${base}/runs`, { name: HTML, type: "smoke", caseIds: [tc.id] }).then((run) => {
            const runCase = run.cases[0]!.id;
            api("PATCH", `${base}/runs/${run.id}/cases/${runCase}`, { result: "fail", note: HTML, version: 0 });
            cy.request<S["Bug"]>({
              method: "POST", url: `/api${base}/bugs`,
              headers: { Origin: Cypress.config("baseUrl") ?? "", "Idempotency-Key": crypto.randomUUID() },
              body: { title: HTML, stepsToReproduce: HTML, expected: HTML, actual: HTML, severity: "major", runCaseId: runCase },
            }).its("body").then((bug) => {
              cy.visit("/projects");
              cy.contains("main a", HTML.slice(0, 120)).should("be.visible");
              cy.contains("header", user.displayName).should("be.visible");
              cy.visit(`${base}/members`);
              cy.contains("main", user.displayName).should("be.visible");
              for (const path of ["cases", `cases/${tc.id}`, "runs", `runs/${run.id}?case=${runCase}`, "bugs", `bugs/${bug.id}`, `bugs/new?runCase=${runCase}&run=${run.id}`, ""]) {
                cy.visit(`${base}/${path}`);
                expectText();
              }
            });
          });
        });
      });
    });
  });

  it("in what is announced and asked: a result, a conflict, a dialog", () => {
    signup("Nok");
    newProject().then((project) => {
      const base = `/projects/${project.id}`;
      const body = { title: HTML, steps: [{ action: "a", expected: "b" }], expectedResult: "c", priority: "high" };
      api<S["TestCase"]>("POST", `${base}/cases`, body).then((tc) => {
        api<S["RunDetail"]>("POST", `${base}/runs`, { name: "Run", type: "smoke", caseIds: [tc.id] }).then((run) => {
          cy.visit(`${base}/runs/${run.id}`);
          cy.contains("main h2", HTML).should("be.visible");
          api("PATCH", `${base}/runs/${run.id}/cases/${run.cases[0]!.id}`, { result: "fail", note: HTML, version: 0 });
          resultButton("Pass").click();
          expectText('[aria-live="polite"]:visible');
          cy.visit(`${base}/cases/${tc.id}`);
          button("Delete").click();
          expectText("dialog[open]");
        });
      });
    });
  });
});
