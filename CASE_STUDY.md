# Case study: testdesk

| | |
|---|---|
| What | A web app where a small QA team writes test cases, runs them and reports bugs |
| Role | Tawan: problem, scope, design direction, approval of each step, testing by hand. AI agents: the API contract, the tests, most of the code and the reviews |
| When | 18 to 24 December 2026 |
| Built with | Vue 3, TypeScript, Pinia, Express 5, PostgreSQL, OpenAPI 3.1, Vitest, Cypress, Postman, Vercel, Neon |
| Live | https://testdesk-five.vercel.app (demo accounts on the login page) |

## Why

A small QA team often keeps test cases and bug reports in spreadsheets. Editing a case changes what last month's report seems to say, two testers overwrite each other, and it is hard to see which failed case already has a bug.

It was also my first project with Vue and Cypress.

## What it does

- Test cases with steps, expected result, priority and tags; search and CSV export.
- Runs of three kinds: regression, smoke and UAT. A result takes one key: P, F, B or S.
- A bug report that starts from the failed result with the steps already filled in.
- A dashboard with the pass rate of the last runs and the bugs that are not fixed yet.
- Login with a password, Google or GitHub. Projects are shared only between people whose email is verified.
- API tokens for one project, and an MCP server through which an AI assistant reads and writes cases, records results and reports bugs. A plugin for Claude Code installs it with one line.

## Decisions

| Question | Choice | Reason |
|---|---|---|
| Should a run point to its cases or copy them? | Copy | A report has to say what was tested then, not what the case says today |
| Two people test the same case at once | The second one gets a 409 and sees the first result | Silently keeping the last one loses somebody's work |
| Double click on "Create bug" | An idempotency key, so the second request returns the first bug | A retry after a lost answer must not file the bug twice |
| Someone opens a project they are not in | 404, the same as for a project that does not exist | 403 would confirm that the id is real |
| Where to count failed logins | In the database | Serverless instances do not share memory |
| Somebody opened an account with my address before me | When I log in with Google or GitHub it becomes mine, and the old password, sessions and API tokens stop | Otherwise the first person keeps a way into an account I trust |
| What may an AI assistant do | Read, write cases, start runs, record results, report bugs. No tool deletes or closes a run | Text in a case can tell an assistant to delete things. It cannot do what has no route |
| Prisma or SQL by hand | SQL by hand | The queries can be read and discussed in the code |

## How it was built

1. Requirements and ten acceptance criteria.
2. The API contract (`contract/openapi.yaml`) before any code. Both sides use the types made from it.
3. Failing tests for one slice.
4. Code for that slice. Antigravity CLI wrote most of it and could not edit the tests or the contract.
5. Claude Code ran the checks again itself, reviewed the code, and wrote a failing test for each defect it found.

A separate agent, which had not built the app, did the UX audit. Its report is in [docs/ux-audit.md](docs/ux-audit.md) as it was written, with what became of each finding.

## Results on 24 December 2026

- 559 unit and API tests, 234 Cypress tests, 29 tests of the MCP server and a Postman collection of 70 requests with 105 checks pass in CI, on PostgreSQL 18.
- The same Postman collection passes against the live app.
- Claude Code tested a small coffee shop through testdesk in five situations, three times each: normal results, a bug that is known already, a page behind a login, a colleague who was faster, and an order hidden in a test case. The database had the right answer 15 of 15 times. It was 15 of 15 without the skill too, so these situations do not show what the skill adds to the short instructions of the server. Raw result: [docs/ai-eval.json](docs/ai-eval.json).
- Lighthouse on the login page: performance 99 on mobile and 100 on desktop, accessibility 100.
- The UX audit and two code reviews of the first version found 25 critical and major defects. All were fixed, each after a failing test.
- Login and API tokens got their own security reviews. What they found that mattered was fixed the same way.

## What the tests did not catch

- **Typed text was overwritten.** Words typed while a save was on its way disappeared when the answer came. Every test was green. A code review found it.
- **A bug could only move forward.** After the first deploy I pressed the wrong status and had no way back. The code followed the requirement; the requirement was wrong. Now every move can be undone, and a closed bug can be reopened.
- **Wrong passwords could lock the demo for everybody.** The limit per email made sense for private accounts and not for a shared one. The demo accounts now have only the limit per address.

- **Text could be saved in the name of somebody else.** After "Your session ended", a second person could log in in another tab, and Save on the first tab went through as them. A security review found it; now nothing is written until the same person is back.
- **A token came back to life.** Removing an owner stopped their tokens, and adding the person again months later would have started them again. Now removal revokes them.
- **A token could be born too late.** A request allowed just before an account was taken back by its real owner saved a working token just after. A test now lets each of these things happen in that gap.
- **A table nobody could read.** At one width the names of tokens stood one letter to a line. No test measured it; a screenshot showed it.

## Limits

- No team outside the project has used it yet.
- The demo data is shared, so a visitor can change what the next one sees.
- No attachments, no password reset, and no live updates between browsers.
- Smaller findings of the audit that are still open are listed in its report.
