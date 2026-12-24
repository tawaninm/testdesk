# testdesk

A web app for a small QA team: write test cases, run them, and report what broke.

**Live: https://testdesk-five.vercel.app** (one click logs you in as a demo user) · [Case study](CASE_STUDY.md) · [![ci](https://github.com/tawaninm/testdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/tawaninm/testdesk/actions/workflows/ci.yml)

![A regression run in testdesk: the cases are stops on a blue line, and the open case has its steps and the keys for Pass, Fail, Blocked and Skip](docs/images/run.webp)

- **Test cases** with preconditions, steps, expected result, priority and tags. Search, filter, export to CSV.
- **Runs** (regression, smoke, UAT) take a copy of the chosen cases, so later edits do not change history. Results are set with the keys P, F, B and S or with buttons. When two people test the same case, the second one sees the first one's result instead of overwriting it.
- **Bugs** start from a failed result with the report already filled in, and move through open, in progress, fixed, verified and closed. Only the allowed steps are offered, and every move can be taken back.
- **Dashboard** with the pass rate of the last runs, bugs that are not fixed yet, and who did what.
- **AI assistants can test too.** An owner makes an API token for one project, and the [MCP server](#for-ai-assistants) lets Claude Code read and write cases, record results and report bugs with it. It has no tool that deletes.

Built by one person with AI coding agents. [How it was built](#how-it-was-built) says who did what.

How to use it, and how to call its API: [docs](https://testdesk-five.vercel.app/docs), also as [plain Markdown](https://testdesk-five.vercel.app/docs.md) for AI assistants.

## Try it on your machine

Needs Node 22.12 or newer. No database to install: without one, the app runs on an in-memory Postgres ([PGlite](https://pglite.dev)).

```bash
npm ci
npm run build
npm run start:local     # http://localhost:4173
```

The login page has two demo accounts, one click each. Nok is the tester and Mint the developer on two sample projects, one in English and one in Thai. The data is gone when you stop the server. "Continue with Google" and "Continue with GitHub" lead to a stand-in there, so no real account is needed.

## For AI assistants

Make a token on the Members page of a project (owners only). Then type this in Claude Code, which asks for the token:

```text
/plugin install testdesk --marketplace tawaninm/testdesk
```

The plugin is this repository: [`skills/testdesk`](skills/testdesk/SKILL.md) says how to test, and the MCP server at `/api/mcp` has the tools. Other assistants can use the address or start `mcp/` as a program: [three ways to connect](https://testdesk-five.vercel.app/docs#for-ai-assistants).

Ten tools: `get_project`, `list_cases`, `get_case`, `list_runs`, `get_run`, `list_bugs`, `create_case`, `start_run`, `record_result`, `file_bug`. What the assistant does appears in the name of the owner who made the token, and revoking the token stops it at once.

## Stack

| Part | Used |
|---|---|
| Frontend | Vue 3, TypeScript, Vite, Pinia, Vue Router, plain CSS |
| Backend | Node.js, Express 5, TypeScript |
| Database | PostgreSQL, SQL written by hand through `pg` |
| Contract | OpenAPI 3.1; both sides use the types generated from it |
| Login | Password, or Google and GitHub through OAuth with PKCE, written by hand on `node:crypto` |
| Tests | Vitest, Supertest against real Postgres, Cypress, axe |

```text
contract/openapi.yaml   the agreement between frontend and backend
db/migrations/          schema
server/src/             routes (HTTP) -> services (rules) -> repositories (SQL)
server/demo/            sample data
web/src/                the Vue app
mcp/                    MCP server for AI assistants, a package of its own; the app serves it at /api/mcp
skills/testdesk/        how an assistant tests with it; with .claude-plugin/ a Claude Code plugin
server/test/            integration tests
cypress/e2e/            browser tests
docs/                   requirements, screens, test plan (partly in Thai)
```

## Decisions worth a question

- **A run copies its cases.** A report from last month has to say what was tested then, not what the case says today.
- **Conflicts are shown, not hidden.** Every result carries a version. A save with an old version gets 409 with the current result, and the page shows whose it is and keeps your note.
- **Filing a bug twice gives one bug.** The form sends an idempotency key, so a double click or a retry after a lost answer does not make a second report.
- **A project you are not in does not exist.** One middleware guards every project route and answers 404, so an id cannot be used to find out what is there.
- **An email address counts only after it was verified.** An account that somebody opened with your address and never verified becomes yours when you log in with Google or GitHub: the old password, sessions and API tokens stop.
- **A token opens a short list of routes.** Everything else answers 403, so a route added later is closed to programs until somebody opens it. A request with both a cookie and a token is refused.
- **Rate limiting lives in the database**, because serverless instances do not share memory.
- **Pass rate = passed / (passed + failed + blocked).** Skipped and untested cases do not count. A run with nothing counted says "no results", not 0%.

## Tests

```bash
npm run typecheck && npm run lint
npm run test:unit                    # rules without a database
npm run test:int                     # the API; uses TEST_DATABASE_URL, or PGlite when it is not set
python scripts/verify.py e2e         # builds the app and runs every Cypress spec
python scripts/verify.py mcp         # talks to the MCP server as an assistant does, as a program and over HTTP
python scripts/eval_ai.py            # Claude Code tests a small shop through it, 30 times; uses your Claude account
python scripts/verify.py postman     # runs postman/testdesk.postman_collection.json: every endpoint, and the refusals
```

CI runs all of it on every push, on Postgres 18: 559 unit and API tests, 231 browser tests, 105 Postman checks and 29 tests of the MCP server on 24 December 2026. [docs/test-plan.md](docs/test-plan.md) ties each acceptance criterion and each point of the OWASP Top 10 to the test that covers it. Some examples:

- `authz.test.ts` reads every operation from the OpenAPI file and calls it with the wrong account, so a new route without a guard fails the build.
- `xss.cy.ts` puts markup in every text field and checks on each page that it is shown as text.
- `a11y.cy.ts` opens every page at three widths and fails on sideways scrolling or on a serious axe finding.

`TEST_DATABASE_URL` is wiped on every run. The setup refuses any host that is not local.

## How it was built

Tawan chose the problem, decided scope and design, and approved each step. Claude Code wrote the contract, the failing tests and the reviews. Antigravity CLI wrote most of the code that makes the tests pass, and was not allowed to edit the tests or the contract.

The reviews mattered. Text typed while a save was on its way got overwritten, and leaving a page during a create pulled the user back. The tests of that time did not catch either one. Each defect found that way got a failing test before its fix.

## Not included

File attachments, notifications by email, password reset, Jira or GitHub sync, live updates between browsers.

## Deployment

Live at https://testdesk-five.vercel.app: the pages as static files and the API as one function on Vercel, next to a Postgres on Neon, both in Singapore. A push to `main` deploys. `vercel.json` holds the routes and the security headers of the pages; the local server sends the same headers, so the browser tests run under the same Content-Security-Policy.

- `npm run migrate` applies the files of `db/migrations` that the database in `DATABASE_URL` has not had yet. Run it before the push that needs them.
- Google and GitHub logins and the verification mails switch on by themselves when their variables are set in Vercel; without them only the password form shows. Mails also need a sender with your own domain: one of `resend.dev` counts as none, because Resend delivers it only to the owner of the account.
- `python scripts/verify.py prod` runs the Postman collection and a short browser visit against the live app.

## Sample data

`npm run seed` puts the two demo accounts and their projects back as they were, on the database in `DATABASE_URL`. It replaces every project that those two accounts own alone. Projects of other people stay, without the demo accounts in them. The demo password is public on purpose.
