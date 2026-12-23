// Shared by the e2e specs. Elements are found the way a user finds them: by label, button text, role.
// Every test signs up its own user with a random email, so specs never depend on each other's data.
import type { components } from "../../shared/api.ts";

export type S = components["schemas"];
export const PASSWORD = "correct horse battery";
export const WIDTHS = [375, 768, 1280] as const;
export const uniqueEmail = () => `u-${crypto.randomUUID()}@example.test`;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exactly = (s: string) => new RegExp(`^\\s*${escapeRe(s)}\\s*$`);
const label = (s: string) => new RegExp(`^\\s*${escapeRe(s)}(\\s*\\(optional\\))?\\s*$`);

// The first visit opens the tour over the page. Only the spec about the tour wants it.
if (!Cypress.spec.name.startsWith("tour")) {
  Cypress.on("window:before:load", (win) => { win.localStorage.setItem("testdesk.tour", "off"); });
}

/** The input, select or textarea of a visible <label> with exactly this text, whether or not it is marked "(optional)". */
export function field(text: string): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy
    .contains("label:visible", label(text))
    .should("have.attr", "for")
    .then((id) => cy.get(`[id="${String(id)}"]`));
}

/** A visible button (not a tab) with exactly this text. */
export function button(text: string): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy.contains('button:not([role="tab"]):visible', exactly(text));
}

/** A result button of a run (Pass, Fail, Blocked, Skip); its key hint is part of the text, so `button` does not match it. */
export function resultButton(action: string): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy.contains('[role="group"][aria-label="Result"] button', action);
}

/** The error text under a field: the field is marked invalid and points at the message. */
export function expectFieldError(text: string, message: string | RegExp): void {
  field(text)
    .should("have.attr", "aria-invalid", "true")
    .and("have.attr", "aria-describedby")
    .then((ids) => {
      const selector = String(ids).split(/\s+/).map((id) => `[id="${id}"]`).join(",");
      cy.contains(selector, message).should("be.visible");
    });
}

/** Text announced to screen readers without moving focus (toast, form error). */
export function expectAnnounced(message: string | RegExp): void {
  cy.contains('[aria-live="polite"]', message).should("be.visible");
}

export function api<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: object): Cypress.Chainable<T> {
  return cy
    .request<T>({
      method,
      url: `/api${path}`,
      headers: { Origin: Cypress.config("baseUrl") ?? "" },
      ...(body ? { body } : {}),
    })
    .then((res) => res.body) as unknown as Cypress.Chainable<T>;
}

/** Signs up through the API; the browser is logged in as this user afterwards. The email counts as verified
 *  (scripts/local-server.ts), so the user can be added to projects, unless the test is about that. */
export function signup(displayName = "Tester", { email = uniqueEmail(), verified = true } = {}): Cypress.Chainable<S["User"]> {
  return api<S["User"]>("POST", "/auth/signup", { email, password: PASSWORD, displayName }).then((user) => {
    if (!verified) return cy.wrap(user, { log: false });
    return cy.request("POST", `/fake/verified?email=${encodeURIComponent(email)}`).then(() => ({ ...user, emailVerified: true }));
  }) as unknown as Cypress.Chainable<S["User"]>;
}

export function login(email: string): Cypress.Chainable<S["User"]> {
  return api<S["User"]>("POST", "/auth/login", { email, password: PASSWORD });
}

export function newProject(name = "Checkout"): Cypress.Chainable<S["Project"]> {
  return api<S["Project"]>("POST", "/projects", { name });
}

/** Makes the cases one after the other and hands over their ids in the same order. */
export function newCases(project: S["Project"], titles: string[], done: (ids: string[]) => void, ids: string[] = []): void {
  const [title, ...rest] = titles;
  if (title === undefined) return done(ids);
  api<S["TestCase"]>("POST", `/projects/${project.id}/cases`, {
    title, preconditions: "", expectedResult: "It works", priority: "medium", steps: [{ action: "Try it", expected: "" }],
  }).then((tc) => newCases(project, rest, done, [...ids, tc.id]));
}

/** Nok is logged in, with the project Checkout and an open run of these cases. */
export function withRun(titles: string[], test: (run: S["RunDetail"], url: string, project: S["Project"], user: S["User"]) => void): void {
  signup("Nok").then((user) => {
    newProject("Checkout").then((project) => {
      newCases(project, titles, (caseIds) => {
        api<S["RunDetail"]>("POST", `/projects/${project.id}/runs`, { name: "Sprint 12", type: "regression", caseIds })
          .then((run) => test(run, `/projects/${project.id}/runs/${run.id}`, project, user));
      });
    });
  });
}

export function expectNoSidewaysScroll(): void {
  cy.document().should((doc) => {
    const { scrollWidth, clientWidth } = doc.documentElement;
    expect(scrollWidth, `page scrollWidth at ${clientWidth}px`).to.be.at.most(clientWidth);
  });
}

interface AxeWindow {
  axe: { run(doc: Document): Promise<{ violations: { id: string; impact: string | null; nodes: { target: unknown[] }[] }[] }> };
}

/** axe-core on the page as it is now; serious and critical findings fail the test (AC9). */
export function expectNoA11yIssues(): void {
  cy.task<string>("axeSource", null, { log: false }).then((source) => {
    cy.window({ log: false }).then(async (win) => {
      (win as unknown as { eval(code: string): void }).eval(source);
      const { violations } = await (win as unknown as AxeWindow).axe.run(win.document);
      const bad = violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
      expect(bad, "serious or critical axe findings").to.deep.equal([]);
    });
  });
}

/** Runs the layout and axe checks at 375, 768 and 1280 px on the page as it is now. */
export function checkEveryWidth(): void {
  for (const width of WIDTHS) {
    cy.viewport(width, 800);
    expectNoSidewaysScroll();
    expectNoA11yIssues();
  }
}
