// AC13, AC21 and AC24 in the browser: login with Google and GitHub, the page behind the link of the mail, and the
// notice for an email that is not verified (docs/pages.md: login, verify-email, projects, and "The session ends").
// The provider is a page of the local server, where anybody can be anybody; so is the mailbox.
import {
  api, button, checkEveryWidth, expectAnnounced, expectFieldError, expectNoSidewaysScroll, field, login, newProject, signup, uniqueEmail,
  PASSWORD, type S,
} from "../support/e2e.ts";
import { tokenIn } from "../../server/test/captured-mail.ts";
import type { Mail } from "../../server/src/ports.ts";

const PROVIDERS = ["Google", "GitHub"] as const;
const tab = (name: string) => cy.contains('button[role="tab"]', name);
const heading = (text: string) => cy.contains("h1", text).should("be.visible");
/** The link of a provider, by the name a screen reader says. */
const providerLink = (name: (typeof PROVIDERS)[number]) => cy.get(`main a[href^="/api/auth/oauth/${name.toLowerCase()}/start"]:visible`);
const next = (href: string | undefined) => new URL(href ?? "", "http://x").searchParams.get("next");
const providersAre = (providers: string[], mail = true) => cy.intercept("GET", "/api/auth/providers", { providers, mail });

/** The page of the fake provider. */
function atProvider(name: string, email: string, { verified = true, answer = "Allow" } = {}) {
  cy.contains("h1", `Fake ${name}`).should("be.visible");
  field("Email").type(email);
  field("Name").clear().type("Ploy P.");
  if (!verified) cy.get("#verified").uncheck();
  cy.contains("button", answer).click();
}

const mailsTo = (email: string) => cy.request<Mail[]>(`/fake/mail?to=${encodeURIComponent(email)}`).then((res) => res.body);
/** The link in the newest mail, as a path of this app. */
const mailLink = (email: string) => mailsTo(email).then((mails) => `/verify-email#token=${tokenIn(mails.at(-1))}`);
const newcomer = (name = "Nok") => signup(name, { verified: false });

function logIn(email: string) {
  field("Email").type(email);
  field("Password").type(PASSWORD, { log: false });
  button("Log in").click();
}

describe("the links on the login page", () => {
  it("stand on both tabs, right under the submit button, and keep the page that was asked for", () => {
    cy.visit("/login?next=%2Fdocs%23runs");
    for (const [name, submit] of [["Log in", "Log in"], ["Sign up", "Sign up"]] as const) {
      tab(name).click();
      for (const provider of PROVIDERS) {
        providerLink(provider).should(([link]) => expect(link!.innerText.trim()).to.equal(`Continue with ${provider}`))
          .invoke("attr", "href").then((href) => expect(next(href)).to.equal("/docs#runs"));
      }
      button(submit).then(([above]) => {
        providerLink("Google").then(([google]) => {
          providerLink("GitHub").then(([github]) => {
            const [a, b, c] = [above!, google!, github!].map((el) => el.getBoundingClientRect());
            expect(b!.top, "under the button").to.be.at.least(a!.bottom);
            expect(b!.top - a!.bottom, "with nothing between them").to.be.at.most(40);
            expect(c!.top - b!.bottom, "one under the other").to.be.within(8, 16);
            expect(c!.width, "as wide").to.be.closeTo(b!.width, 1);
          });
        });
      });
    }
    cy.viewport(768, 800);
    providerLink("Google").then(([google]) => providerLink("GitHub").should(([github]) => {
      expect(github!.getBoundingClientRect().top, "side by side where both fit").to.be.closeTo(google!.getBoundingClientRect().top, 1);
    }));
  });

  it("are reached with Tab, right after the submit button, and show where the focus is", () => {
    cy.visit("/login");
    providerLink("GitHub").should("be.visible");
    button("Log in").focus();
    for (const provider of PROVIDERS) {
      cy.press(Cypress.Keyboard.Keys.TAB);
      providerLink(provider).should("have.focus").then(([link]) => {
        const { outlineStyle, outlineWidth } = getComputedStyle(link!);
        expect(`${outlineStyle} ${outlineWidth}`).not.to.match(/none|(^|\s)0px/);
      });
    }
  });

  it("only those that are set up are there; without any, or without an answer, there is no row and no message", () => {
    providersAre(["github"]);
    cy.visit("/login");
    providerLink("GitHub").should("be.visible");
    providerLink("Google").should("not.exist");
    for (const answer of [{ body: { providers: [] } }, { statusCode: 503, body: { error: { code: "x", message: "x" } } }, { forceNetworkError: true }]) {
      cy.intercept("GET", "/api/auth/providers", answer).as("asked");
      cy.visit("/login");
      cy.wait("@asked");
      button("Log in").should("be.enabled");
      cy.get('a[href*="/api/auth/oauth/"]').should("not.exist");
      cy.get('[aria-live="polite"]').should(($all) => expect($all.text()).not.to.match(/google|github|try again/i));
    }
  });
});

describe("login with a provider", () => {
  for (const provider of PROVIDERS) {
    it(`${provider}: the first time makes the account, the second time opens it again, on the page that was asked for`, () => {
      const email = uniqueEmail();
      cy.visit("/login");
      providerLink(provider).click();
      atProvider(provider, email);
      cy.location("pathname").should("eq", "/projects");
      cy.contains("header", "Ploy P.").should("be.visible");
      cy.contains("is not verified yet").should("not.exist");
      newProject("Made with a provider").then((project) => {
        button("Log out").click();
        cy.location("pathname").should("eq", "/login");
        cy.visit(`/projects/${project.id}/cases?tag=a`);
        cy.location("pathname").should("eq", "/login");
        providerLink(provider).click();
        atProvider(provider, email);
        cy.location("pathname").should("eq", `/projects/${project.id}/cases`);
        cy.location("search").should("eq", "?tag=a");
      });
    });
  }

  it("Cancel says so once; the page that was asked for is kept", () => {
    cy.visit("/login?next=%2Fdocs");
    providerLink("Google").click();
    atProvider("Google", "nobody@example.test", { answer: "Cancel" });
    expectAnnounced("You cancelled the login.");
    cy.location("pathname").should("eq", "/login");
    cy.location("search").should("not.contain", "oauth").and("contain", "next=");
    cy.reload();
    providerLink("Google").should("be.visible").invoke("attr", "href").then((href) => expect(next(href)).to.equal("/docs"));
    cy.contains("You cancelled the login.").should("not.exist");
  });

  it("an email that is not verified there opens nothing", () => {
    cy.visit("/login");
    providerLink("GitHub").click();
    atProvider("GitHub", uniqueEmail(), { verified: false });
    expectAnnounced("Your email is not verified there. Verify it with Google or GitHub first, or sign up with a password.");
    cy.visit("/projects");
    cy.location("pathname").should("eq", "/login");
  });

  it("every other reason has its own sentence, and an unknown one is not shown as it came", () => {
    const failed = "Google or GitHub did not answer. Please try again.";
    for (const [reason, message] of [
      ["expired", "That login took too long or was opened twice. Please try again."],
      ["limited", "Too many tries. Wait a few minutes."],
      ["failed", failed],
      ["%3Cb%3Eyour%20bank%3C%2Fb%3E", failed],
    ] as const) {
      cy.visit(`/login?oauth=${reason}`);
      expectAnnounced(message);
      cy.location("search").should("eq", "");
      cy.contains("your bank").should("not.exist");
    }
  });
});

describe("a login with a provider that failed, for somebody who is logged in", () => {
  it("says so on the projects", () => {
    newcomer();
    cy.visit("/projects");
    providerLink("Google").click();
    atProvider("Google", "nobody@example.test", { answer: "Cancel" });
    cy.location("pathname").should("eq", "/projects");
    expectAnnounced("You cancelled the login.");
    cy.location("search").should("eq", "");
  });
});

describe("the page behind the link of the mail", () => {
  it("verifies the account that is logged in, and takes the token out of the address", () => {
    newcomer().then(({ email }) => {
      mailLink(email).then((link) => {
        cy.visit(link);
        heading("Your email is verified").should("have.focus");
        cy.contains("main", `Owners can now add ${email} to their projects.`).should("be.visible");
        cy.location("hash").should("eq", "");
        cy.title().should("contain", "testdesk");
        cy.contains("main a", "Go to projects").click();
        cy.location("pathname").should("eq", "/projects");
        cy.contains("h1", "Projects").should("be.visible");
        cy.contains("is not verified yet").should("not.exist");
      });
    });
  });

  it("logged out: asks for the login first, never puts the token in an address, and goes on by itself", () => {
    newcomer().then(({ email }) => {
      mailLink(email).then((link) => {
        cy.clearCookies();
        cy.intercept("POST", "/api/auth/verify-email").as("sent");
        cy.visit(link);
        heading("Log in to verify your email");
        cy.contains("main", "Log in with the account that asked for this mail.").should("be.visible");
        cy.get("@sent.all").should("have.length", 0);
        cy.contains("main a", "Log in").click();
        cy.location("pathname").should("eq", "/login");
        cy.location("href").should("not.contain", link.split("token=")[1]);
        logIn(email);
        cy.location("pathname").should("eq", "/verify-email");
        heading("Your email is verified").should("have.focus");
      });
    });
  });

  it("a link of somebody else, or an old one, does not work; a new one is one click away", () => {
    newcomer("Stranger").then((stranger) => {
      mailLink(stranger.email).then((link) => {
        newcomer("Me").then((me) => {
          cy.visit(link);
          heading("This link does not work any more").should("have.focus");
          cy.contains("main", "It works once, for 30 minutes, and only for the account that asked for it.").should("be.visible");
          button("Send a new link").click();
          expectAnnounced(`Mail sent to ${me.email}`);
          mailsTo(me.email).should("have.length", 2);
          api<S["User"]>("GET", "/auth/me").its("emailVerified").should("equal", false);
        });
      });
    });
  });

  it("logged out, with Google instead of the password: that verified it, and the page says so", () => {
    newcomer().then(({ email }) => {
      mailLink(email).then((link) => {
        cy.clearCookies();
        cy.visit(link);
        cy.contains("main a", "Log in").click();
        providerLink("Google").click();
        atProvider("Google", email);
        cy.location("pathname").should("eq", "/verify-email");
        heading("Your email is verified");
      });
    });
  });

  it("a second link in the same tab is checked too, and the browser history keeps no token", () => {
    newcomer("Stranger").then((stranger) => {
      mailLink(stranger.email).then((theirs) => {
        newcomer("Me").then((me) => {
          mailLink(me.email).then((mine) => {
            cy.visit(theirs);
            heading("This link does not work any more");
            cy.visit(mine); // only the hash changes, so the page is not loaded again
            heading("Your email is verified").should("have.focus");
            cy.location("hash").should("eq", "");
            cy.window().then((win) => {
              for (const link of [theirs, mine]) expect(JSON.stringify(win.history.state)).not.to.contain(link.split("token=")[1]);
            });
          });
        });
      });
    });
  });

  it("without a token, for example after a reload, says what to do", () => {
    newcomer();
    cy.visit("/verify-email");
    heading("Open the link in the mail again");
  });

  it("keeps the token while the server is away, so Retry is enough", () => {
    newcomer().then(({ email }) => {
      mailLink(email).then((link) => {
        cy.intercept({ method: "POST", url: "/api/auth/verify-email", times: 1 }, { statusCode: 503, body: { error: { code: "service_unavailable", message: "x" } } });
        cy.visit(link);
        button("Retry").click();
        heading("Your email is verified").should("have.focus");
      });
    });
  });

  it("has no sideways scroll and no serious axe finding in any state, down to 320 px", () => {
    const check = () => { checkEveryWidth(); cy.viewport(320, 640); expectNoSidewaysScroll(); };
    newcomer("Stranger").then((stranger) => {
      mailLink(stranger.email).then((link) => {
        cy.clearCookies();
        cy.visit(link);
        heading("Log in to verify your email");
        check();
        newcomer("ก".repeat(80)).then((me) => {
          cy.visit("/verify-email");
          heading("Open the link in the mail again");
          check();
          cy.visit("/projects"); // a change of the hash alone does not load the page again
          cy.visit(link);
          heading("This link does not work any more");
          check();
          mailLink(me.email).then((own) => {
            cy.visit("/projects");
            cy.visit(own);
            heading("Your email is verified");
            check();
          });
        });
      });
    });
  });
});

describe("the notice for an email that is not verified", () => {
  const notice = () => cy.contains("[data-stop]", "is not verified yet");

  it("stands above the projects, says what works, and is gone once the email is verified", () => {
    newcomer().then(({ email }) => {
      newProject("Mine");
      cy.visit("/projects");
      notice().should("contain.text", `${email} is not verified yet, so you cannot share projects with other people. Your own projects work.`)
        .and("contain.text", "Log in with Google or GitHub using this address (your password stops working then), or open the link in our mail.");
      for (const provider of PROVIDERS) providerLink(provider).invoke("attr", "href").then((href) => expect(next(href)).to.equal("/projects"));
      notice().then(([above]) => cy.contains("main a", "Mine").then(([project]) => {
        expect(above!.getBoundingClientRect().bottom).to.be.at.most(project!.getBoundingClientRect().top);
      }));
      mailLink(email).then((link) => {
        cy.visit(link);
        heading("Your email is verified");
        cy.visit("/projects");
        cy.contains("main a", "Mine").should("be.visible");
        cy.contains("is not verified yet").should("not.exist");
      });
    });
  });

  it("without providers it speaks of the mail only", () => {
    providersAre([]);
    newcomer();
    cy.visit("/projects");
    notice().should("contain.text", "open the link in our mail").and("not.contain.text", "Google");
    cy.get('main a[href*="/api/auth/oauth/"]').should("not.exist");
  });

  it("while no mails go out it speaks of Google and GitHub only", () => {
    providersAre(["google", "github"], false);
    newcomer();
    cy.visit("/projects");
    notice().should("contain.text", "To verify it, log in with Google or GitHub using this address. Your password stops working then.")
      .invoke("text").should("not.match", /our mail|Send again/i);
    for (const provider of PROVIDERS) providerLink(provider).should("be.visible");
    checkEveryWidth();
  });

  it("Send again: one mail for a double click, and says where it went, when it was too often, and when it failed", () => {
    newcomer().then(({ email }) => {
      cy.visit("/projects");
      cy.intercept("POST", "/api/auth/verify-email/resend", (req) => req.on("response", (res) => { res.setDelay(500); }));
      button("Send again").dblclick();
      button("Send again").should("be.disabled");
      expectAnnounced(`Mail sent to ${email}`);
      button("Send again").should("be.enabled").and("have.focus");
      mailsTo(email).should("have.length", 2);

      const refused = (statusCode: number, code: string) =>
        cy.intercept("POST", "/api/auth/verify-email/resend", { statusCode, body: { error: { code, message: "x" } } });
      refused(429, "rate_limited");
      button("Send again").click();
      expectAnnounced("You can send 3 mails an hour. Try again later.");
      refused(502, "mail_not_sent");
      button("Send again").click();
      expectAnnounced("The mail could not be sent to this address. Log in with Google or GitHub instead.");
    });
  });

  it("leads to the provider and back: the same account, with its projects, without the notice", () => {
    newcomer().then(({ email }) => {
      newProject("Mine");
      cy.visit("/projects");
      providerLink("Google").click();
      atProvider("Google", email);
      cy.location("pathname").should("eq", "/projects");
      cy.contains("main a", "Mine").should("be.visible");
      cy.contains("is not verified yet").should("not.exist");
    });
  });

  it("has no sideways scroll and no serious axe finding, down to 320 px, and its controls are reached with Tab", () => {
    newcomer().then(() => {
      cy.visit("/projects");
      notice().should("be.visible");
      checkEveryWidth();
      cy.viewport(320, 640);
      expectNoSidewaysScroll();
      providerLink("Google").focus();
      cy.press(Cypress.Keyboard.Keys.TAB);
      providerLink("GitHub").should("have.focus");
      cy.press(Cypress.Keyboard.Keys.TAB);
      button("Send again").should("have.focus");
    });
  });
});

describe("AC21 adding a member whose email is not verified", () => {
  /** What the owner reads under the field after trying to add this address. */
  function refusedWith(projectId: string, email: string, message: string) {
    cy.visit(`/projects/${projectId}/members`);
    field("Email").type(email);
    button("Add member").click();
    expectFieldError("Email", message);
    field("Email").should("have.focus");
  }

  it("while no mails go out the advice is Google or GitHub only", () => {
    providersAre(["google", "github"], false);
    newcomer("Mali").then((mali) => {
      signup("Owner");
      newProject("Team").then(({ id }) => refusedWith(id, mali.email, "This person has not verified their email yet. Ask them to log in with Google or GitHub."));
    });
  });

  it("R9: an owner whose own email is not verified is told so", () => {
    newcomer();
    newProject("Mine").then(({ id }) => refusedWith(id, uniqueEmail(), "Verify your own email first. The projects page says how."));
  });

  it("is refused under the field, and works after they opened the link", () => {
    newcomer("Mali").then((mali) => {
      mailLink(mali.email).then((link) => {
        signup("Owner").then((owner) => {
          newProject("Team").then((project) => {
            const add = () => {
              cy.visit(`/projects/${project.id}/members`);
              field("Email").type(mali.email);
              button("Add member").click();
            };
            add();
            expectFieldError("Email", "This person has not verified their email yet. Ask them to log in with Google or GitHub, or to open the link in our mail.");
            field("Email").should("have.focus");

            api("POST", "/auth/login", { email: mali.email, password: PASSWORD });
            cy.visit(link);
            heading("Your email is verified");
            api("POST", "/auth/login", { email: owner.email, password: PASSWORD });
            add();
            cy.contains("main tr", mali.email).should("contain.text", "Mali");
          });
        });
      });
    });
  });
});

describe("the session ends for an account without a password", () => {
  const dialog = () => cy.get("dialog[open]");
  /** Somebody who came with Google has typed something, and the session is over. */
  function typedAndExpired(test: (email: string) => void) {
    const email = uniqueEmail();
    cy.visit("/login");
    providerLink("Google").click();
    atProvider("Google", email);
    cy.location("pathname").should("eq", "/projects");
    newProject().then((project) => {
      cy.visit(`/projects/${project.id}/cases/new`);
      field("Title").type("Typed before the end");
      field("Action").type("Open the page");
      field("Expected result").type("It opens");
      cy.clearCookies();
      button("Save").click();
      dialog().should("contain.text", "Your session ended").and("contain.text", "Continue with Google");
      test(email);
    });
  }
  const providerInDialog = (name: string) => dialog().find(`a[href^="/api/auth/oauth/${name.toLowerCase()}/start"]`);
  const backInThisTab = () => cy.window().then((win) => { win.dispatchEvent(new Event("focus")); });

  it("the provider opens in a new tab, and coming back closes the dialog with the text still there", () => {
    typedAndExpired((email) => {
      for (const name of PROVIDERS) providerInDialog(name).should("have.attr", "target", "_blank").and("have.attr", "rel").and("contain", "noopener");
      // The other tab: the login itself is checked above, here the browser only gets a session of the same user
      cy.intercept("GET", "/api/auth/me", (req) => req.continue()).as("me");
      backInThisTab();
      cy.wait("@me");
      dialog().should("contain.text", "Your session ended"); // nobody is logged in yet
      loginInOtherTab(email);
      backInThisTab();
      dialog().should("not.exist");
      expectAnnounced("Logged in. What you typed is not saved yet.");
      field("Title").should("have.value", "Typed before the end");
      button("Save").click();
      cy.location("pathname").should("match", /\/cases\/[0-9a-f-]{36}$/);
    });
  });

  it("somebody else in the other tab does not take over the text", () => {
    typedAndExpired(() => {
      const other = uniqueEmail();
      signup("Somebody Else", { email: other });
      backInThisTab();
      dialog().should("contain.text", `You are logged in as ${other} in the other tab`);
      field("Title").should("have.value", "Typed before the end");
    });
  });

  /** A types a case in a project that B is in as well; the session ends, "Not now", and B logs in in the other tab. */
  function typedByA(test: (b: string, project: S["Project"]) => void) {
    const [a, b] = [uniqueEmail(), uniqueEmail()];
    signup("Ben", { email: b });
    signup("Ann", { email: a });
    newProject().then((project) => {
      api("POST", `/projects/${project.id}/members`, { email: b });
      cy.visit(`/projects/${project.id}/cases/new`);
      field("Title").type("Typed by Ann");
      field("Action").type("Open the page");
      field("Expected result").type("It opens");
      cy.clearCookies();
      button("Save").click();
      dialog().contains("button", "Not now").click();
      dialog().should("not.exist");
      login(b);
      test(b, project);
    });
  }

  it("after \"Not now\" the text is not saved in the name of somebody else who logged in meanwhile", () => {
    typedByA((b, project) => {
      button("Save").click();
      dialog().should("contain.text", `You are logged in as ${b} in the other tab`);
      field("Title").should("have.value", "Typed by Ann");
      api<{ total: number }>("GET", `/projects/${project.id}/cases`).its("total").should("equal", 0);
      dialog().within(() => {
        field("Password").type(PASSWORD, { log: false });
        button("Log in").click();
      });
      dialog().should("not.exist");
      button("Save").click();
      cy.location("pathname").should("match", /\/cases\/[0-9a-f-]{36}$/);
    });
  });

  it("after \"Not now\" and leaving the page, the app shows who is logged in now", () => {
    typedByA(() => {
      cy.contains("header a", "testdesk").click();
      dialog().contains("button", "Discard").click();
      cy.location("pathname").should("eq", "/projects");
      cy.get("header").should("contain.text", "Ben").and("not.contain.text", "Ann");
    });
  });

  /** Goes through the pages of the fake provider with requests; the cookies are those of the browser. */
  function loginInOtherTab(email: string) {
    cy.request("/api/auth/oauth/google/start?next=/projects").then((page) => {
      const address = page.redirects!.at(-1)!.replace(/^\d+: /, "");
      cy.request({ method: "POST", url: address, form: true, body: { answer: "allow", email, name: "Ploy P.", verified: "on" } })
        .its("status").should("equal", 200);
    });
  }
});
