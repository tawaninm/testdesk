# testdesk - requirements

Source: `C:\Dev\TAWAN-OS\TAWAN-OS-AGENT\scratch\tasks\hod-vue-test-tracker\plan.md` (approved by Tawan 2026-12-18).

## Problem
A small QA team keeps test cases and bug reports in spreadsheets. Results of a run get mixed with later edits, and it is hard to see which failed cases already have a bug.

## Users and roles
- **Owner** of a project: everything a member can do, plus add or remove members and delete the project.
- **Member**: create and edit test cases, start and close runs, record results, create and move bugs.
- A person who is not a member of a project cannot see that it exists.

## Features (must)
1. Sign up, log in, log out: email and password, Google, or GitHub. An email address counts only after it was verified (rules below).
2. Projects: list my projects, create one (creator becomes owner), add a member by email; the address must be verified.
3. Test cases: title, preconditions, steps (ordered list), expected result, priority (low/medium/high/critical), tags. Create, edit, soft delete, search by title or tag.
4. Test runs: name, type (regression/smoke/UAT), pick cases. The run stores a copy of each case at start. Record a result per case: pass, fail, blocked, skipped, with a note. Close the run; a closed run is read only.
5. Bug reports: created from a failed result (prefilled with the case steps and expected result) or on their own. Fields: title, steps to reproduce, expected, actual, severity (minor/major/critical/blocker), status, linked result.
6. Bug status flow: open -> in_progress -> fixed -> verified -> closed; fixed, verified and closed -> reopened -> in_progress. Every move can be taken back (Tawan, 2026-12-23: a wrong click could not be undone, and a closed bug could never come back).
7. Dashboard per project: pass rate of the latest 5 runs, open bugs by severity.
8. CSV export of test cases and of one run's results.

## Rules for accounts and email addresses
Approved by Tawan on 2026-12-23 (plan `testdesk-social-login`). The reason for all of them: anybody can type anybody's address into "Sign up".

| Rule | Why |
|---|---|
| R1 An account at Google or GitHub is recognised by its number there (provider, subject), never by its email. | An email can change, or be given to another person. So an account never gets a second login of the same provider: the new owner of an address is turned away, not let in. |
| R2 A Google or GitHub login is linked to an account that exists already only when the provider says the email is verified. | Otherwise somebody enters your address at GitHub and gets into your account here. |
| R3 When that account never verified its email, linking also removes its password, ends its sessions, deletes its open mail links and revokes the API tokens it made, all at once or not at all. | A stranger may have signed up with your address and wait for you to come. After the link they are out. The price: whoever signed up themselves logs in with Google or GitHub from then on. |
| R4 The database holds only the sha256 of login states and mail links. They end (10 and 30 minutes) and work once. | A copy of the database logs nobody in. |
| R5 The address the provider sends people back to comes from the configuration, and the page after the login is always one of this app. | No link of ours leads to a foreign website. |
| R6 An account without a password answers a password login like a wrong password, just as slowly. | The answer does not tell who has an account. |
| R7 A mail link confirms only the account that is logged in. | Your click on a mail you did not ask for does not confirm a stranger's account in your name. |
| R8 Until the email is verified the account works, but nobody can add it to a project. | An owner who adds "nok@company.com" gives the project to the real Nok. |
| R9 An owner whose own email is not verified cannot add anybody. The answer is the same for every address. | Otherwise somebody signs up as "boss@company.com" and invites people in that name, or uses throwaway accounts to find out who has an account. |

- Accounts from before 2026-12-23 and the two demo accounts count as verified.
- Verification mails need a sender with a domain of our own in Resend. There is none yet (Tawan, 2026-12-24), so no mail goes out, no page speaks of one, and everybody verifies by logging in with Google or GitHub. Mails switch on by themselves when `MAIL_FROM` has such a domain.
- Limits: 30 tries to add a member per person in 15 minutes, because the answer tells who has an account; 40 starts and callbacks per IP in 15 minutes (20 logins); 3 mails an hour with "Send again", also when a mail could not be sent; 20 sign-ups and "Send again" together per IP in 15 minutes. The mail does not hold the name somebody signed up with: it would let anybody send their own text to any address through testdesk.
- Kept from a provider: which one, the subject, and for a new account name and email. No access token. No code, state, token or secret goes into a log.
- A provider that is not set up has no link and answers 404. Removing its settings is the way back.

## Rules for API tokens
A token is a key for a program, for example an AI assistant that runs the tests. Whoever holds it needs no password.

| Rule | Why |
|---|---|
| T1 A token opens one project. Every other project answers 404, also when the same person owns it. | A token that leaks reaches one project. |
| T2 It is shown once. The database holds its sha256 and its first 9 characters, the log only those 9. | A copy of the database or the log opens nothing. |
| T3 Scope `read` or `write`, chosen when it is made. A read token gets 403 on every write. | A program that only reports needs no more. |
| T4 No token reads or changes members or tokens, deletes anything, or makes a project. | A program cannot lock people out, cannot collect their email addresses, and nothing it does removes work. One thing it may do is final, as for a person: closing a run. |
| T5 It works in the name of the owner who made it, and stops at once when it is revoked, when that person leaves the project, when they are no longer an owner, or when the project is deleted. | Nobody keeps a way in after leaving. |
| T6 A token and a session cookie in one request are refused. Only a request with a token and without a cookie needs no Origin. | A foreign page cannot use a made-up token to get around the CSRF guard of the cookie. |

- Limit: 120 requests a minute for each token.
- Tokens do not end by themselves. The list shows when each was last used, so an owner can revoke what nobody uses.

## Not in scope
File attachments, email other than the verification mail, password reset, setting a password on a Google or GitHub account, unlinking a provider, other providers, account settings, Jira/GitHub sync, realtime updates, AI.

## Acceptance criteria
AC1-AC10 in plan.md section 8, AC11 for API tokens (rules T1-T6), and AC13-AC24 for the account rules (L1-L12 in the plan `testdesk-social-login`). AC12: an AI assistant works through the MCP server, as a program (`mcp/`) or at `/api/mcp`, where rules T1-T6 hold as well: it takes a token only, never the session cookie. Each maps to a test in `docs/test-plan.md`.

## Non-functional
- Responsive at 375, 768, 1280 px, no horizontal scroll.
- WCAG 2.2 AA; axe finds 0 serious or critical issues.
- API p95 under 500 ms for list endpoints with 500 rows on Neon free tier (warm).
- Lists are paginated, max 100 rows per page. The projects of a user and the members of a project come whole: a small team has few of both.
