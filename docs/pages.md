# testdesk - page spec

Six screens. Every screen works at 375, 768 and 1280 px. Tokens come from `design/tokens.json`; names in `code` below are token paths.

## Visual direction
Direction "Line", chosen by Tawan on 2026-12-22 from three playable prototypes: a run is a route, a case is a station.
- A navy band (`color.band`) carries the shell, the page title and the result strip. Work happens below it on white panels over a light cool neutral, in dense tables.
- The result strip is the signature: one station per case, joined by a line. It fills as results are set and comes back on the runs list and the dashboard. Built once in `web/src/run/` (`RunStrip`, `ResultMark`, `ResultButtons`, `results.ts`); every screen reuses it.
- Each result has its own shape as well as colour and a text label: circle with tick = passed, diamond with cross = failed, square with two bars = blocked, short bar with arrows = skipped, empty ring = untested. Never colour alone.
- Yellow (`color.here`) only means "you are here": the current case, the current page in the nav. Not for buttons, warnings or decoration.
- Actions are navy (`color.accent`), white on the band. The focus ring is blue on light surfaces and white on the band (blue on navy is 2.88:1).
- Type: one family with Thai and Latin (`font.sans`, Bai Jamjuree, self-hosted). Ids and counts use tabular figures.
- Motion only answers an action: 140 ms on a result, and one play-back of the strip when a run is finished. Both off with reduced motion.

Patterns not to use: cream or beige background, gradient hero blocks, glassmorphism, italic words inside headings, "01 / 02 / 03" section labels, pill-shaped primary buttons, emoji in headings or buttons, card grids where a table fits, decorative illustrations, centred marketing layout on app screens.

## Layout shell (all screens after login)
- Top bar: product name, project switcher (select), user menu (log out).
- Nav in the band under the top bar (Dashboard, Test cases, Runs, Bugs, Members), at every width; on a narrow phone it scrolls sideways inside its own box, never the page.
- Every screen starts with `PageHeader` (title, actions on the right, the strip below when the screen has one), then a `.page-body`.
- Content max width 1200 px, side padding `space.8` desktop, `space.4` mobile.
- After a failed submit the cursor goes to the first field with an error. After an action removes the button that had focus, focus goes to the page title. A click outside a dialog with fields does not close it.
- On mobile, buttons and fields are at least 44 px high (`control-height.touch`); nothing clickable is under 24 px.
- Tables at < 768 px turn into stacked rows (label: value), not a sideways-scrolling table.

## Screen: login
Route: `/login`. Tabs "Log in" and "Sign up" (real `<button role="tab">`).
- Fields: email, password (sign up adds display name). Labels above fields, error text under the field, linked by `aria-describedby`.
- Wrong email or password: one message "Email or password is wrong" in an `aria-live="polite"` region; do not say which one.
- Demo hint under the form: the two demo accounts (from seed data, ticket F6).
- Beside the form (below it on mobile): "Try a test run", six cases that test this login page itself, so a visitor can use the result keys before having an account. Nothing is sent to the API. Pass rate follows the API rule (skipped not counted, blocked counted). The shortcuts work only while focus is inside this panel (WCAG 2.1.4).
States: idle, submitting (button disabled + spinner text "Logging in"), error, rate limited ("Too many tries, wait 1 minute").
API: `POST /api/auth/login`, `POST /api/auth/signup`, `GET /api/auth/me` (on app load, redirect to `/projects` if logged in).

## Screen: projects
Route: `/projects`, and `/projects/{projectId}/members`.
- List of my projects: name, my role, open bugs, last run date. Button "New project" opens a `<dialog>` with name and description.
- Members page: table of members (name, email, role); owner sees "Add member" (email field) and "Remove". Removing yourself as the last owner is refused with a message.
States: empty ("No projects yet" + New project button), loading (skeleton rows), error (message + Retry), saving.
API: `GET /api/projects`, `POST /api/projects`, `GET /api/projects/{projectId}`, `DELETE /api/projects/{projectId}`, `GET /api/projects/{projectId}/members`, `POST /api/projects/{projectId}/members`, `DELETE /api/projects/{projectId}/members/{userId}`.

## Screen: cases
Route: `/projects/{projectId}/cases`, `/projects/{projectId}/cases/new`, `/projects/{projectId}/cases/{caseId}`.
- Table: id, title, priority, tags, updated. Search box (title) and "Tag" (text input with suggestions from the cases on screen; the API has no tag list). Both are kept in the URL, so Back returns to the same list. Pagination 50 per page.
- Checkbox per row + "Start run with N selected" (goes to `runs/new?cases=<ids>`). The selection covers the page on screen and is cleared when the list changes.
- Editor: title, preconditions (textarea), steps (ordered list: add, remove, move up/down with buttons, each step has action + expected), expected result, priority (select), tags (comma separated). Save, Cancel, Delete (confirm `<dialog>`; soft delete, message says it can be restored for 30 days). A new case opens its own page after saving; saving again stays there. Leaving with unsaved changes asks first ("Keep editing" / "Discard").
- "Export CSV" button downloads the filtered list.
- Duplicate title: allowed, shows a warning under the field "Another case has this title".
States: empty, loading, error, saving, saved (toast in `aria-live` region), validation errors per field.
API: `GET /api/projects/{projectId}/cases`, `POST /api/projects/{projectId}/cases`, `GET /api/projects/{projectId}/cases/{caseId}`, `PATCH /api/projects/{projectId}/cases/{caseId}`, `DELETE /api/projects/{projectId}/cases/{caseId}`, `GET /api/projects/{projectId}/cases/export`.

## Screen: run
Route: `/projects/{projectId}/runs`, `/projects/{projectId}/runs/new`, `/projects/{projectId}/runs/{runId}`.
- Runs list: name, type, status (open/closed), progress bar with counts (pass/fail/blocked/skipped/untested as text too), created by, date.
- New run: name, type (radio: regression, smoke, UAT), selected cases (prefilled from the cases screen, can add more by search).
- Run detail: left list of run cases with result label; right panel shows the selected case's copy (preconditions, steps, expected) and result buttons Pass / Fail / Blocked / Skip plus a note. Keyboard: arrow keys move between cases, P/F/B/S set the result, U undoes (shortcuts listed on screen, can be turned off, and every action also has a button). A result moves on to the next untested case; Fail stays for the note. "Fails here" on a step starts the note with that step. On mobile the panel opens below the list.
- After "Fail": button "Create bug" opens the bug form prefilled.
- "Close run" (confirm dialog). Closed run: result buttons hidden, banner "This run is closed".
- "Export CSV" for the run's results.
States: empty run list, loading, error, saving a result (row shows "Saving"), conflict (another person changed this result: show the newer value and who set it), closed.
API: `GET /api/projects/{projectId}/runs`, `POST /api/projects/{projectId}/runs`, `GET /api/projects/{projectId}/runs/{runId}`, `PATCH /api/projects/{projectId}/runs/{runId}/cases/{runCaseId}`, `POST /api/projects/{projectId}/runs/{runId}/close`, `GET /api/projects/{projectId}/runs/{runId}/export`.

## Screen: bugs
Route: `/projects/{projectId}/bugs`, `/projects/{projectId}/bugs/new`, `/projects/{projectId}/bugs/{bugId}`.
- Table: id, title, severity, status, linked case, updated. Filters: status, severity.
- Form: title, steps to reproduce, expected, actual, severity. When opened from a failed result, the linked run case is shown read-only at the top.
- Detail: fields + status control that shows only the allowed next statuses as buttons (for example "Start work", "Mark fixed", "Verify", "Close", "Reopen").
- Delete (soft, confirm dialog).
States: empty, loading, error, saving, invalid transition (message from API), duplicate submit (second click returns the same bug, no second row).
API: `GET /api/projects/{projectId}/bugs`, `POST /api/projects/{projectId}/bugs`, `GET /api/projects/{projectId}/bugs/{bugId}`, `PATCH /api/projects/{projectId}/bugs/{bugId}`, `POST /api/projects/{projectId}/bugs/{bugId}/transition`, `DELETE /api/projects/{projectId}/bugs/{bugId}`.

## Screen: dashboard
Route: `/projects/{projectId}` (default screen of a project).
- Pass rate of the latest 5 runs: horizontal bars with the percentage as text and the counts; "no results" for a run with nothing counted.
- Open bugs by severity: 4 numbers with labels (blocker, critical, major, minor), each links to the filtered bug list.
- Recent activity: the last 10 changes (case edited, result set, bug moved) with who and when.
States: empty project (links to "Write your first test case"), loading, error.
API: `GET /api/projects/{projectId}/dashboard`.
