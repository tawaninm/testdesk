// AC9 over the whole app with the sample projects in it: real texts, long lists, Thai. The specs of each screen check
// their own states (errors, dialogs, empty lists); this one makes sure that no page was forgotten.
import { api, checkEveryWidth, type S } from "../support/e2e.ts";
import { DEMO_PASSWORD, DEMO_USERS } from "../../shared/demo.ts";

const asNok = () => api<S["User"]>("POST", "/auth/login", { email: DEMO_USERS[0].email, password: DEMO_PASSWORD });
const first = <T>(path: string) => api<{ items: T[] }>("GET", path).then(({ items }) => items[0]!);

/** Waits for the page itself, then checks every width, one h1, and a title of its own. */
function check(path: string, ready: string | RegExp, titles: Set<string>) {
  cy.visit(path);
  cy.contains("main", ready).should("be.visible");
  cy.get("h1").should("have.length", 1);
  cy.title().then((title) => {
    expect(titles.has(title), `"${title}" is used by one page only`).to.equal(false);
    titles.add(title);
  });
  checkEveryWidth();
}

describe("every page with the sample projects", () => {
  it("the pages outside a project", () => {
    const titles = new Set<string>();
    check("/login", "Log in as Nok", titles);
    asNok();
    check("/projects", "Coffee pre-order", titles);
    check("/no-such-page", /not found/i, titles);
  });

  for (const name of ["Coffee pre-order", "ห้องสมุดออนไลน์"]) {
    it(`every page of ${name}`, () => {
      asNok();
      api<S["ProjectSummary"][]>("GET", "/projects").then((projects) => {
        const base = `/projects/${projects.find((p) => p.name === name)!.id}`;
        const titles = new Set<string>();
        first<S["TestCase"]>(`${base}/cases`).then((tc) => {
          first<S["RunSummary"]>(`${base}/runs`).then((run) => {
            first<S["Bug"]>(`${base}/bugs`).then((bug) => {
              check(base, run.name, titles);
              check(`${base}/cases`, tc.title, titles);
              check(`${base}/cases/new`, "Expected result", titles);
              check(`${base}/cases/${tc.id}`, "Expected result", titles);
              check(`${base}/runs`, run.name, titles);
              check(`${base}/runs/new?cases=${tc.id}`, tc.title, titles);
              check(`${base}/runs/${run.id}`, run.name, titles);
              check(`${base}/bugs`, bug.title, titles);
              check(`${base}/bugs/new`, "Steps to reproduce", titles);
              check(`${base}/bugs/${bug.id}`, "Steps to reproduce", titles);
              check(`${base}/members`, DEMO_USERS[1].displayName, titles);
            });
          });
        });
      });
    });
  }
});
