// The line is the structure of every screen (docs/pages.md, Visual direction): it has to sit where it claims to.
import { api, expectNoSidewaysScroll, newProject, signup, type S } from "../support/e2e.ts";

const NAV = ["Dashboard", "Test cases", "Runs", "Bugs", "Members"];
const tab = (name: string) => cy.contains('button[role="tab"]', name);

function centre(el: Element): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** The first or last point of the page's own line, in viewport pixels. */
function lineEnd(doc: Document, end: "first" | "last"): { x: number; y: number } {
  const path = doc.querySelector<SVGPathElement>("[data-line-path]");
  if (!path) throw new Error("no line on this page");
  const p = path.getPointAtLength(end === "first" ? 0 : path.getTotalLength());
  const box = path.ownerSVGElement!.getBoundingClientRect();
  return { x: p.x + box.left, y: p.y + box.top };
}

function newCases(project: S["Project"], titles: string[]): void {
  for (const title of titles) {
    api("POST", `/projects/${project.id}/cases`, { title, steps: [{ action: "a", expected: "b" }], expectedResult: "c", priority: "low" });
  }
}

describe("the line in the app", () => {
  it("a project has the same colour in the list, on its pages and after a reload", () => {
    signup();
    newProject("Colour");
    cy.visit("/projects");
    cy.contains("main tr", "Colour").find("[data-line]").invoke("css", "background-color").then((colour) => {
      cy.contains("main a", "Colour").click();
      cy.get("header [data-line]").should("have.css", "background-color", String(colour));
      cy.get("[data-line-path]").should("have.css", "stroke", String(colour));
      cy.reload();
      cy.get("header [data-line]").should("have.css", "background-color", String(colour));
    });
  });

  it("each page hangs from its own stop, and the whole nav fits, down to 320 px", () => {
    signup();
    newProject("Stops").then((project) => {
      cy.visit(`/projects/${project.id}`);
      for (const width of [1280, 768, 375, 320]) {
        cy.viewport(width, 800);
        for (const name of NAV) {
          cy.contains("nav a", name).click();
          cy.contains("nav a", name).should("have.attr", "aria-current", "page");
          cy.document().should((doc) => {
            const from = lineEnd(doc, "first");
            const stop = centre(doc.querySelector("nav a[aria-current] [data-nav-stop]")!);
            expect(from.x, `${name} at ${width}: x`).to.be.closeTo(stop.x, 1.5);
            expect(from.y, `${name} at ${width}: y`).to.be.closeTo(stop.y, 1.5);
            for (const a of doc.querySelectorAll("nav a")) {
              const r = a.getBoundingClientRect();
              expect(r.left >= 0 && r.right <= width, `${a.textContent} is inside ${width} px`).to.equal(true);
            }
          });
          expectNoSidewaysScroll();
        }
      }
    });
  });

  it("the line ends at the last case, and follows when the list gets shorter", () => {
    signup();
    newProject("Ends").then((project) => {
      newCases(project, ["One", "Two", "Three"]);
      cy.visit(`/projects/${project.id}/cases`);
      const endsAtLastRow = (rows: number) => {
        cy.get("main tbody tr").should("have.length", rows);
        cy.document().should((doc) => {
          const last = [...doc.querySelectorAll("main tbody tr")].at(-1)!;
          const row = last.getBoundingClientRect();
          expect(lineEnd(doc, "last").y).to.be.within(centre(last).y, row.bottom); // past its stop, not into the next row
        });
      };
      endsAtLastRow(3);
      cy.get("#cases-search").type("Two");
      endsAtLastRow(1);
    });
  });

  it("every case can be selected at once on a phone too", () => {
    signup();
    newProject("Phone").then((project) => {
      newCases(project, ["One", "Two"]);
      cy.viewport(375, 800);
      cy.visit(`/projects/${project.id}/cases`);
      // Unpicked, it is a white dot: it can only be seen on the line, so it has to stand in the same column as the rows
      cy.get('input[aria-label="Select all cases on this page"]').should(($all) => {
        const middle = (el: Element) => el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2;
        const row = $all[0]!.ownerDocument.querySelector("tbody input[type=checkbox]")!;
        expect(middle($all[0]!)).to.be.closeTo(middle(row), 1);
      });
      cy.get('input[aria-label="Select all cases on this page"]').should("be.visible").check();
      for (const width of [375, 320]) {
        cy.viewport(width, 800);
        cy.contains("button", "Start run with 2 selected").should("be.visible").and(($b) => {
          const r = $b[0]!.getBoundingClientRect(); // a fixed bar that is too wide is cut off without any page scroll
          expect(r.left >= 0 && r.right <= width, `inside ${width} px`).to.equal(true);
        });
        expectNoSidewaysScroll();
      }
    });
  });
});

describe("the line on the login page", () => {
  it("the first four stops are level with the parts of the form they test, on both tabs", () => {
    const level = () => {
      cy.document().should((doc) => {
        const stops = [...doc.querySelectorAll('section[aria-label="Sample run"] ol button')];
        const parts = ["tabs", "email", "password", "send"].map((p) =>
          [...doc.querySelectorAll(`[data-part="${p}"]`)].find((el) => el.getClientRects().length > 0)!);
        parts.forEach((part, i) => expect(centre(stops[i]!).y, `stop ${i + 1}`).to.be.closeTo(centre(part).y, 2));
      });
    };
    for (const width of [1280, 768, 375]) {
      cy.viewport(width, 800);
      cy.visit("/login");
      level();
      tab("Sign up").click();
      level();
      cy.contains('button:not([role="tab"]):visible', "Sign up").click(); // the errors push the form down
      level();
    }
  });
});
