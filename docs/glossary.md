# Glossary

| Term | Meaning | Not the same as |
|---|---|---|
| Project | A product under test. Holds members, test cases, runs and bugs. | |
| Member | A user who belongs to a project, with role `owner` or `member`. | |
| Verified email | An address that somebody has shown to be theirs: by the link in our mail, or because Google or GitHub vouches for it. | An address typed into "Sign up" |
| Identity | Who somebody is at Google or GitHub: the provider and the subject, a number that never changes. An account can have several. | The email |
| Test case | A reusable check: preconditions, steps, expected result. Editable. | A result |
| Test run | One execution of a chosen set of cases, of type regression, smoke or UAT. | |
| Run case | The copy of a test case taken when the run started. Edits to the case later do not change it. | Test case |
| Result | The outcome of one run case: `untested`, `pass`, `fail`, `blocked`, `skipped`, with a note. | |
| Pass rate | passed / (total - skipped - untested). Shown as "no results" when the divisor is 0. | |
| Bug report | A defect with steps to reproduce, expected, actual, severity and status. May link to a failed result. | |
| Severity | Impact of a bug: minor, major, critical, blocker. | Priority (of a test case) |
| Priority | How important a test case is to run: low, medium, high, critical. | Severity |
| Soft delete | Row gets `deleted_at` and is hidden everywhere. The app cannot bring it back, so it tells people that a delete is for good. | |
