# testdesk - page spec

Six screens. Every screen works at 375, 768 and 1280 px. Tokens come from `design/tokens.json`; names in `code` below are token paths.

## Visual direction
- A work tool people sit in for an hour: light neutral surface, dense tables, one accent (`color.accent`, blue) for primary actions and focus.
- Result and status colours always come with a text label and an icon shape, never colour alone.
- Type: one sans family (`font.sans`, Inter with system fallback) and a mono (`font.mono`) for ids and step numbers.

Patterns not to use: cream or beige background, gradient hero blocks, glassmorphism, italic words inside headings, "01 / 02 / 03" section labels, pill-shaped primary buttons, emoji in headings or buttons, card grids where a table fits, decorative illustrations, centred marketing layout on app screens.

## Layout shell (all screens after login)
- Top bar: product name, project switcher (select), user menu (log out).
- Left nav at >= 1024 px (Dashboard, Test cases, Runs, Bugs, Members); at < 1024 px the nav becomes a row of links under the top bar that scrolls sideways inside its own box, never the page.
- Main area max width 1200 px, padding `space.6` desktop, `space.4` mobile.
- Tables at < 768 px turn into stacked rows (label: value), not a sideways-scrolling table.

## Screen: login
Route: `/login`. Tabs "Log in" and "Sign up" (real `<button role="tab">`).
- Fields: email, password (sign up adds display name). Labels above fields, error text under the field, linked by `aria-describedby`.
- Wrong email or password: one message "Email or password is wrong" in an `aria-live="polite"` region; do not say which one.
- Demo hint under the form: the two demo accounts (from seed data).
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
- Table: id (mono), title, priority, tags, updated. Search box (title), tag filter (select), pagination 50 per page.
- Checkbox per row + "Start run with selected" (goes to run creation with the ids).
- Editor: title, preconditions (textarea), steps (ordered list: add, remove, move up/down with buttons, each step has action + expected), expected result, priority (select), tags (comma separated). Save, Cancel, Delete (confirm `<dialog>`; soft delete, message says it can be restored for 30 days).
- "Export CSV" button downloads the filtered list.
- Duplicate title: allowed, shows a warning under the field "Another case has this title".
States: empty, loading, error, saving, saved (toast in `aria-live` region), validation errors per field.
API: `GET /api/projects/{projectId}/cases`, `POST /api/projects/{projectId}/cases`, `GET /api/projects/{projectId}/cases/{caseId}`, `PATCH /api/projects/{projectId}/cases/{caseId}`, `DELETE /api/projects/{projectId}/cases/{caseId}`, `GET /api/projects/{projectId}/cases/export`.

## Screen: run
Route: `/projects/{projectId}/runs`, `/projects/{projectId}/runs/new`, `/projects/{projectId}/runs/{runId}`.
- Runs list: name, type, status (open/closed), progress bar with counts (pass/fail/blocked/skipped/untested as text too), created by, date.
- New run: name, type (radio: regression, smoke, UAT), selected cases (prefilled from the cases screen, can add more by search).
- Run detail: left list of run cases with result label; right panel shows the selected case's copy (preconditions, steps, expected) and result buttons Pass / Fail / Blocked / Skip plus a note. Keyboard: arrow keys move between cases, P/F/B/S set the result (shortcuts listed on screen, and every action also has a button). On mobile the panel opens below the list.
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
