# testdesk - requirements

Source: `C:\Dev\TAWAN-OS\TAWAN-OS-AGENT\scratch\tasks\hod-vue-test-tracker\plan.md` (approved by Tawan 2026-12-18).

## Problem
A small QA team keeps test cases and bug reports in spreadsheets. Results of a run get mixed with later edits, and it is hard to see which failed cases already have a bug.

## Users and roles
- **Owner** of a project: everything a member can do, plus add or remove members and delete the project.
- **Member**: create and edit test cases, start and close runs, record results, create and move bugs.
- A person who is not a member of a project cannot see that it exists.

## Features (must)
1. Sign up, log in, log out (email + password).
2. Projects: list my projects, create one (creator becomes owner), add a member by email.
3. Test cases: title, preconditions, steps (ordered list), expected result, priority (low/medium/high/critical), tags. Create, edit, soft delete, search by title or tag.
4. Test runs: name, type (regression/smoke/UAT), pick cases. The run stores a copy of each case at start. Record a result per case: pass, fail, blocked, skipped, with a note. Close the run; a closed run is read only.
5. Bug reports: created from a failed result (prefilled with the case steps and expected result) or on their own. Fields: title, steps to reproduce, expected, actual, severity (minor/major/critical/blocker), status, linked result.
6. Bug status flow: open -> in_progress -> fixed -> verified -> closed; fixed, verified and closed -> reopened -> in_progress. Every move can be taken back (Tawan, 2026-12-23: a wrong click could not be undone, and a closed bug could never come back).
7. Dashboard per project: pass rate of the latest 5 runs, open bugs by severity.
8. CSV export of test cases and of one run's results.

## Not in scope
File attachments, email, password reset, Jira/GitHub sync, realtime updates, AI.

## Acceptance criteria
AC1-AC10 in plan.md section 8; each maps to a test in `docs/test-plan.md`.

## Non-functional
- Responsive at 375, 768, 1280 px, no horizontal scroll.
- WCAG 2.2 AA; axe finds 0 serious or critical issues.
- API p95 under 500 ms for list endpoints with 500 rows on Neon free tier (warm).
- Lists are paginated, max 100 rows per page. The projects of a user and the members of a project come whole: a small team has few of both.
