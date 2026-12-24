# testdesk - page spec

Seven screens and the docs. Every screen works at 375, 768 and 1280 px. Tokens come from `design/tokens.json`; names in `code` below are token paths.

## Visual direction
Direction "Line", approved by Tawan on 2026-12-23 from a playable prototype: a run is a route, a case is a stop.
- Black on white, square corners, no cards and no shadows. The line is the structure of the page, not a decoration on it: the nav is a line, and each page hangs from its own stop.
- The only colour is the line, and the line is the project (`color.line`, picked from the project id in `web/src/line/project-line.ts`, so everybody sees the same one). Two projects may share a colour; the name always stands next to it. No colour for errors, severity or status.
- Results are told apart by shape and a word: circle with tick = passed, diamond with cross = failed, square with two bars = blocked, short bar = skipped, white dot = untested. The current case is the train, a black capsule on the line.
- What needs attention is a black plate (`.plate`): the result buttons, a form alert, a dialog title, a toast. A field with an error has a thick bottom border and a bold message.
- Built once and reused: `web/src/line/` draws lines (`LineRoute`, `geometry.ts`, `useRedraw`), `web/src/run/` holds the parts of a run (`RunStops`, `ResultMark`, `ResultButtons`, `results.ts`).
- Icons: Lucide (`@lucide/vue`, ISC licence), one per action, all named in `web/src/icons.ts`. They stand next to a word and never replace it, in the colour of that word, with square line ends (`.lucide` in `base.css`). In the nav each icon stands right above its stop. A result keeps its own mark (`ResultMark`), also on "Fails here". Rows of small buttons that are full on a phone (header, sample logins, steps of a case) show the words only under 768 px (`.words-on-phone`).
- Focus ring: 3 px black, white on black plates.
- Type: `font.sans`, Schibsted Grotesk with Noto Sans Thai, both self-hosted. Ids and counts use tabular figures. Nothing under 14 px, except the nav labels on a narrow phone.
- Motion: the line draws itself once per page load, and the train drives when a result is set. Both off with reduced motion.

Patterns not to use: cream or beige background, gradient hero blocks, glassmorphism, italic words inside headings, "01 / 02 / 03" section labels, pill-shaped primary buttons, emoji in headings or buttons, cards, coloured status pills, decorative illustrations, centred marketing layout on app screens.

## Layout shell (all screens after login)
- Top bar: product name, project switcher (select), user name, "Docs", "Tour", "Log out".
- Nav under the top bar (Dashboard, Test cases, Runs, Bugs, Members): five stops on the project's line. All five fit from 320 px up; the nav never scrolls sideways.
- From the current stop the line turns down into the page and passes every stop in it (`data-stop`: table rows, steps, notices), then ends with a black bar after the last one. Where too little width is left to the right of the stop, and on every phone, it first runs to the left edge (`AppShell`).
- Every screen starts with `PageHeader` (title, actions on the right), then a `.page-body`. Content starts at `--hang`, to the right of the line.
- Content max width 1200 px, side padding `space.8` desktop, `space.4` mobile.
- Unsaved text (case, bug, new run, run note): leaving the page, switching project and "Log out" ask first ("Keep editing" / "Discard"), and closing the tab does too. After "Keep editing" the switcher names the project of the page again (`web/src/unsaved/`).
- The first question "who is logged in" fails (no connection, database asleep): it is asked once more, then the page says "testdesk does not answer" with "Retry". That is not a log-out, and the address stays.
- The session ends (401): with unsaved text the page stays, and the dialog "Your session ended" takes the password on the spot; "Not now" leaves the text to copy. Until the same user is back nothing is saved from this page: pressing Save asks who is logged in, and opens the dialog again when it is nobody or somebody else. Leaving the page drops the old user, so the next page shows who is logged in now. A demo user is told the demo password there. An account that came from Google or GitHub has no password: under the field stand the provider links ("Continue with Google"), which open a new tab here, so the text stays. When the window gets focus again the dialog asks who is logged in; the same user closes it with the usual message, somebody else gets "You are logged in as {email} in the other tab" and it stays open. Without unsaved text the app goes to `/login?next=<page>`, and logging in leads back there. `next` counts only when it is a page of this app.
- A log-out that failed says so and stays on the page.
- Text with Thai letters in it has `lang="th"` (WCAG 3.1.2): `langOf` for a whole text or field, `MixedText` for a sentence of the app with somebody's words in it.
- After a failed submit the cursor goes to the first field with an error. After an action removes the button that had focus, focus goes to the page title. A click outside a dialog with fields does not close it.
- A button that is disabled while it works gets the focus back afterwards. When an action in a dialog fails, focus stays in the dialog on the button that was pressed.
- Fields that can stay empty are marked "(optional)"; the others are required.
- A message (toast) stands at the bottom right, on an open run at the top right, so it never covers the result sign.
- Buttons and fields are 48 px high (`control-height.md`), small ones 40 px; nothing clickable is under 24 px.
- Tables at < 768 px turn into stacked rows, not a sideways-scrolling table: the first column as a title, the rest in one line under it as "label value" (no label where the value says enough).

## Tour
On the first visit the page goes dark, one spot at a time stays lit, and a card joined to it by a piece of the line says what it is for (`web/src/tour/`, `web/src/stores/tour.ts`). Three short tours, each on the page where it is needed first:
- Projects: the list ("Every project is a line of its own"), then "New project". Without a project only the second.
- Dashboard of a project: Test cases, Runs, Bugs, Dashboard, in the order of the work.
- An open run: the stops, the steps, the result sign.

A step whose spot is not on the page is left out. "Next", "Back", "Done"; "Skip tour" and Escape end all three for this browser (`localStorage` `testdesk.tour`). "Tour" in the top bar shows the tour of the page again. No other page opens one by itself, so nobody is interrupted in a form. It is a native modal dialog: focus stays in the card, the keys of a run are off, and focus goes back afterwards. When the browser cannot store anything, the tour does not open by itself.

## Screen: docs (`/docs`, `/docs/ai`)
Open to everybody, without a login and without the API. `/docs` is the guide (`docs/guide.md`), `/docs/ai` is "Connect an AI assistant" (`docs/connect-ai.md`): a part each for Claude Code, agy and another assistant, with install, check and remove, then the tools and what to do when it does not work. The two Markdown files are the one source: `web/guide-plugin.ts` renders them when the app is built and puts five files next to them, `/docs.md` and `/connect-ai.md` (the same texts), `/skill.md` (`skills/testdesk/SKILL.md`, how an assistant tests), `/openapi.yaml` (the contract) and `/llms.txt` (what an AI finds where).

- "Copy as Markdown" copies the whole text of the page; "Open Markdown" opens the file. When the browser refuses to copy, the message says to use the file.
- Each heading is a stop on the line and has its own address (`/docs#runs`). The two pages and the headings of this one stand on the right, below 1000 px above the text.
- Each command has a "Copy" button (`components/CodeBlock.vue`). "Copied", or "Could not copy. Select it and copy it by hand.", is said next to it. The words after the language of a fence in the Markdown name the command for a screen reader.
- Reached from the login page ("Read the docs") and from the top bar ("Docs"). "Open the app" leads to the projects.
- When a page changes, `docs/guide.md` changes in the same commit. The commands in the token dialog and in `docs/connect-ai.md` are the same; `tokens.cy.ts` compares them.

## Screen: login
Route: `/login`. Under the headline one line says what the app is: "testdesk is a test case and bug tracker for small QA teams." Tabs "Log in" and "Sign up" (real `<button role="tab">`).
- Fields: email, password (sign up adds display name). Labels above fields, error text under the field, linked by `aria-describedby`.
- Wrong email or password: one message "Email or password is wrong" in an `aria-live="polite"` region; do not say which one.
- Under Google and GitHub: "No account? Sign up", and on the other tab "Have an account? Log in". The underlined word changes the tab and puts the focus on it.
- Below that on the log-in tab, after "Only looking? Open the sample projects without an account.": "Log in as Nok" and "Log in as Mint" open the sample projects (`shared/demo.ts`, `npm run seed`), with both addresses and the password as text below.
- Beside the form (below it under 1100 px): "Test this page before you sign up.", six cases that test this login page itself, so a visitor can use the result keys before having an account. The first four stops stand level with the part of the form they test, on both tabs and with errors showing. Nothing is sent to the API. Pass rate follows the API rule (skipped not counted, blocked counted). The shortcuts work only while focus is inside this panel (WCAG 2.1.4).
- Google and GitHub: right under the submit button of both tabs the links "Continue with Google" and "Continue with GitHub" (`web/src/login/ProviderLinks.vue`; Google does not allow its name alone on a button). They share the width: one under the other in the narrow column of a laptop and on a phone, side by side where both fit. Real links to `/api/auth/oauth/<provider>/start?next=<page>`, small (`control-height-sm`), each with the logo of the provider before the words, hidden from screen readers. Google's G in its four colours on white (its brand rules forbid one colour) is the one exception to "the only colour is the line"; the GitHub mark is black and unchanged. On hover the link stays white with a thick bottom border, so the G keeps its background. Only the providers that `GET /api/auth/providers` names are there; without an answer, or with none, they are left out and nothing says so. The question goes out together with "who is logged in", so the form seldom moves.
- A login at the provider that did not work comes back as `/login?oauth=<reason>`. The message stands in the form alert, `oauth` leaves the address (so a reload does not repeat it) and `next` stays:
  - `cancelled`: "You cancelled the login."
  - `expired`: "That login took too long or was opened twice. Please try again."
  - `unverified`: "Your email is not verified there. Verify it with Google or GitHub first, or sign up with a password."
  - `taken`: "This email belongs to an account that uses another login there. Log in the way you did before."
  - `limited`: "Too many tries. Wait a few minutes."
  - `failed` and any other value: "Google or GitHub did not answer. Please try again."
  - Somebody who is logged in already (they came from the notice on the projects page) lands on the projects, with the same sentence as a message.
States: idle, submitting (button disabled + spinner text "Logging in"), error, rate limited ("Too many tries, wait 1 minute"). The two demo accounts have no limit per email, only per address: nobody can lock them for everybody.
API: `POST /api/auth/login`, `POST /api/auth/signup`, `GET /api/auth/me` (on app load, redirect to `/projects` if logged in), `GET /api/auth/providers`, `GET /api/auth/oauth/{provider}/start`, `GET /api/auth/oauth/{provider}/callback`.

## Screen: verify-email
Route: `/verify-email#token=<token>`, from the link in the mail. Readable without a login, with the header of the docs page (wordmark, "Open the app"), one heading and one or two sentences.
- On opening, the token leaves the address bar and is kept in memory only: it never reaches a server log, the browser history or `next` (the server drops it from a `next` too). A second link opened in the same tab is checked as well. It is sent once somebody is logged in, without a button: a mail scanner has no session, so it cannot use the link up.
- The link confirms the account that is logged in, and only its own. This keeps out a stranger who signed up with your address: your click alone does not confirm their account.
States:
- checking: "Checking the link"
- confirmed: "Your email is verified", "Owners can now add {email} to their projects.", link "Go to projects"
- not logged in: "Log in to verify your email", "Log in with the account that asked for this mail.", link "Log in" (`/login?next=/verify-email`); after a login with a password the page goes on by itself
- link does not work (400): "This link does not work any more", "It works once, for 30 minutes, and only for the account that asked for it.", button "Send a new link", which behaves as "Send again" below
- no token, for example after a reload: "Open the link in the mail again"; with an account that is verified already, for example after a login with Google on the way, the page says "confirmed" instead
- error (no connection, 503): message and "Retry", with the token still in memory
The heading gets focus when the state changes, and it stands in an `aria-live="polite"` region.
API: `POST /api/auth/verify-email`, `POST /api/auth/verify-email/resend`, `GET /api/auth/me`.

## Screen: projects
Route: `/projects`, and `/projects/{projectId}/members`.
- List of my projects, each on its own line coming in from the page edge: name, my role, bugs not fixed yet, last run date. Button "New project" opens a `<dialog>` with name and description.
- Unverified email: while `emailVerified` is false, a notice stands above the list, as a stop on the line (`data-stop`), not a black plate, because nothing is broken: "{email} is not verified yet, so you cannot share projects with other people. Your own projects work." Then "Log in with Google or GitHub using this address (your password stops working then), or open the link in our mail.", with the provider links (`next=/projects`) and the button "Send again". Without providers the first half of that sentence and the links are left out. While no mails go out (`mail` of `GET /api/auth/providers`) it says "To verify it, log in with Google or GitHub using this address. Your password stops working then." and there is no "Send again".
  - "Send again": disabled while it works; then the message "Mail sent to {email}". 429: "You can send 3 mails an hour. Try again later." 502: "The mail could not be sent to this address." and, with providers, "Log in with Google or GitHub instead."
  - The notice is on this page only, and is gone at the next load after the email was verified elsewhere.
- Members page: table of members (name, email, role); owner sees "Add member" (email field) and "Remove", which asks first and names the member. Adding somebody whose email is not verified is refused under the field: "This person has not verified their email yet. Ask them to log in with Google or GitHub, or to open the link in our mail." (the last part only while mails go out). An owner whose own email is not verified reads "Verify your own email first. The projects page says how." After 30 tries in 15 minutes: "Too many tries, wait {n} minutes", also under the field. Removing yourself as the last owner is refused with a message in that dialog. Under the table the owner has the section "API tokens", then "Delete project", with a confirm dialog that names it and says that it is for every member and for good.
- API tokens (`web/src/tokens/ApiTokens.vue`, owner only; a member sees nothing of it and the page does not ask for the list): heading as a stop on the line, then "A program or an AI assistant with a token can use this project without your password." and the links "How to use one" (`/docs#api-tokens`) and "Connect an AI assistant" (`/docs/ai`).
  - Form: "Token name", the choice "Read" (chosen at first) or "Read and write" as radio buttons in a fieldset "What it may do", button "Create token".
  - After creating: dialog "Copy the token now" with the value in a read-only field that is focused and selected, "It is shown this once. Whoever has it can read this project, so keep it out of chats and code." (or "read and change") and the button "Copy". Under it "Connect an AI assistant": radio buttons "Claude Code" (chosen at first), "agy", "Another assistant", and the commands for the chosen one with the token in them, each with its own "Copy"; a link to `/docs/ai` in a new tab, because the token would be lost; then "Done". After copying: "Copied", said in the dialog, because the page behind it is not read out. When the browser refuses to copy: "Could not copy. Select it and copy it by hand." in the dialog. After "Done" the value is nowhere in the page.
  - Table: name with a second line "{first 9 characters}, made by {owner}", "May" (Read / Read and write), "Last used" (date, or "Never"), button "Revoke", which asks first: "Revoke {name}? Programs that use it stop at once." A token that is gone already just leaves the list.
  - States: "No tokens yet"; "Could not load the tokens. Please try again." with Retry; saving.
States: empty ("No projects yet" + New project button), loading (skeleton rows), error (message + Retry), saving.
API: `GET /api/projects`, `POST /api/projects`, `GET /api/projects/{projectId}`, `DELETE /api/projects/{projectId}`, `GET /api/projects/{projectId}/members`, `POST /api/projects/{projectId}/members`, `DELETE /api/projects/{projectId}/members/{userId}`, `GET /api/projects/{projectId}/tokens`, `POST /api/projects/{projectId}/tokens`, `DELETE /api/projects/{projectId}/tokens/{tokenId}`, `POST /api/auth/verify-email/resend`.

## Screen: cases
Route: `/projects/{projectId}/cases`, `/projects/{projectId}/cases/new`, `/projects/{projectId}/cases/{caseId}`.
- Table: id, title with its tags under it, priority, updated. "Search title or ID" ("TC-5" finds that case) and "Tag" (text input with suggestions from the cases on screen; the API has no tag list). Both are kept in the URL, so Back returns to the same list. Pagination 50 per page.
- The checkboxes are the stops on the line; a picked case becomes an interchange. With something picked, a black bar at the bottom holds "Clear" and "Start run with N selected" (goes to `runs/new?cases=<ids>`). "Select all" is written next to its checkbox at every width. The selection covers the page on screen and is cleared when the list changes.
- Editor: title, preconditions (textarea), steps (ordered list: add, remove, move up/down with buttons, each step has action + expected), expected result, priority (select), tags (comma separated). Save, Cancel, Delete (confirm `<dialog>`; the message says that it cannot be undone and that runs keep their copy). A new case opens its own page after saving; saving again stays there. Leaving with unsaved changes asks first ("Keep editing" / "Discard").
- "Export CSV" button downloads the filtered list.
- Duplicate title: allowed, shows a warning under the field "Another case has this title".
States: empty, loading, error, saving, saved (toast in `aria-live` region), validation errors per field.
API: `GET /api/projects/{projectId}/cases`, `POST /api/projects/{projectId}/cases`, `GET /api/projects/{projectId}/cases/{caseId}`, `PATCH /api/projects/{projectId}/cases/{caseId}`, `DELETE /api/projects/{projectId}/cases/{caseId}`, `GET /api/projects/{projectId}/cases/export`.

## Screen: run
Route: `/projects/{projectId}/runs`, `/projects/{projectId}/runs/new`, `/projects/{projectId}/runs/{runId}`.
- Runs list, newest first, 50 per page: name (link), type, status (open/closed), the counts in words ("3 passed, 1 failed, 2 untested"; a zero is left out), pass rate, started by, date. Button "New run".
- New run: name, type (radio: regression, smoke, UAT), "Cases in the new run" (a list, prefilled from `?cases=<ids>`, each with "Remove"), and "Add cases": the cases of the project, 50 at a time ("Show more"), each with "Add", and "Add all N" for what is listed; the search on top filters them by title. A project without cases gets the link "Write your first test case". Cases that are gone are left out and counted in a message. Without a case: "Choose at least one case". Leaving with a name or chosen cases asks first; cases that came with the link alone do not count. Leaving while the run is being created does not pull the user back.
- Run detail: the cases are stops down the line (`RunStops` as rows, `ol[aria-label="Cases in this run"]`), beside them the copy of the current case (title as `h2`, preconditions, steps, expected), the note and the result sign. The result sign stays at the bottom of the screen at every width, with what was just done and "Undo" on top of it. In a very low window it stands in the page instead. The current case is kept in the URL (`?case=<runCaseId>`).
- A result is saved at once, together with the note, and moves on to the next untested case. Fail stays and brings the note and its buttons into view above the sign: "Save note", "Next untested", a link to every bug already reported from this result ("BUG-7"), and "Create bug" (`bugs/new?runCase=<runCaseId>&run=<runId>`), which saves the note first because the report starts with it. "Fails here" on a step fails the case and starts the note with "Step 2: ", with the cursor in it. A result that is on its way is not sent twice, and its answer lands on its own case wherever the user is by then. Typing a note counts as a move: a late failure does not change the case on screen.
- An unsaved note stays with its case; leaving the page with one asks first ("Keep editing" / "Discard").
- With focus on a stop, the arrows, Home and End reach every case, also in a closed run and with the shortcuts off (WCAG 2.1.1).
- Keyboard: arrows move, P/F/B/S set the result, N puts the cursor in the note, U takes the last result back (by saving the old one); a note that was saved or typed after it stays. On a Thai keyboard layout the same keys work. Never while typing in a field or with a dialog open. The checkbox "Keyboard shortcuts" turns them off for this browser (WCAG 2.1.4); every action also has a button ("Undo").
- When every case of an open run has a result, also when it is opened again: the pass rate as heading ("50% passed", "1 of 2 cases that ran passed"), with focus on it. The stops still open their case, so a result can be corrected.
- "Close run" (confirm dialog, says how many are untested). Closed run: no result buttons, no keys, banner "This run is closed". A note typed before somebody else closed the run stays on the page to copy.
- "Export CSV" for the run's results.
States: empty run list, loading, error, saving a result (row shows "Saving"), conflict 409 `version_conflict` (another person was faster: the line on the result sign says that it was not saved and who was first, the page shows the newer result and note; a typed note is kept, otherwise the field takes the colleague's note; pressing again saves over it), conflict 409 `run_closed` (the page becomes a closed run and the line says which result was not saved), save failed (the old result comes back, with "try again"), closed, not found.
API: `GET /api/projects/{projectId}/runs`, `POST /api/projects/{projectId}/runs`, `GET /api/projects/{projectId}/runs/{runId}`, `PATCH /api/projects/{projectId}/runs/{runId}/cases/{runCaseId}`, `POST /api/projects/{projectId}/runs/{runId}/close`, `GET /api/projects/{projectId}/runs/{runId}/export`.

## Screen: bugs
Route: `/projects/{projectId}/bugs`, `/projects/{projectId}/bugs/new`, `/projects/{projectId}/bugs/{bugId}`.
- Table: id, title with the linked case under it, severity, status, updated; newest first, 50 per page. Filters "Status" and "Severity" (selects, "Any" first), kept in the URL. Status in words ("in progress"); after "Any" the Status filter has "not fixed yet" (`status=not_fixed`: open, in progress and reopened), which the dashboard links to.
- Form: Title, Steps to reproduce, Expected, Actual, Severity (default major). From a failed result (`?runCase=<id>&run=<id>`) the linked case is shown at the top as a link back to the run, and the report is written already: title = case title, steps = "Before: <preconditions>" and the numbered actions, expected = the case's expected result, actual = the note. Text longer than a field allows is cut there.
- One Idempotency-Key per form, also when trying again. If the API answers 200 (it had the report, the answer was lost), text changed since then is saved with a PATCH, so nothing typed is lost and there is one bug.
- 409 `not_failed`: "This result is no longer failed. Create it again to file the bug without the link."; the text stays and the link is dropped.
- Detail: a link to the failed result it came from, the same fields with "Save", and "Move the bug" with a button per step, as far as the API's `allowedTransitions` has it: Start work (in_progress), Mark fixed, Verify (verified), Close, Reopen (from fixed, verified and closed), and "Back to ..." for one step back. The message after a move ("Moved to fixed") has "Undo" for 12 seconds; it goes back to exactly the status before and does not follow the user to another page. A move does not touch unsaved text. Every move says from which status it starts: when a colleague was first, 409 and "Already fixed" with the status as it is now. Focus goes to the usual next step, or to the status when the bug is closed.
- Save sends only the fields changed here (test cases too), so two people editing different fields both keep their work; afterwards the form shows the bug as it is now. The fields stay open during a request, and what is typed meanwhile is kept.
- Leaving with unsaved text asks first. "Delete" (soft, confirm dialog that names the bug). Deleting what somebody else deleted first counts as deleted.
States: empty, loading, error, saving, invalid transition (message from API), duplicate submit (second click returns the same bug, no second row).
API: `GET /api/projects/{projectId}/bugs`, `POST /api/projects/{projectId}/bugs`, `GET /api/projects/{projectId}/bugs/{bugId}`, `PATCH /api/projects/{projectId}/bugs/{bugId}`, `POST /api/projects/{projectId}/bugs/{bugId}/transition`, `DELETE /api/projects/{projectId}/bugs/{bugId}`.

## Screen: dashboard
Route: `/projects/{projectId}` (default screen of a project).
- The description of the project, when it has one, stands under the title.
- "Bugs not fixed yet" comes first after it, in one line on a laptop, so that it and the latest run are seen without scrolling at 1280x720: four links, "2 blocker", "0 critical", "0 major", "1 minor", to `bugs?status=not_fixed&severity=<severity>`.
- "Latest runs" (`ol`, newest first, 5): name (link to the run), the percentage, the counts in words, and a bar whose filled part is the pass rate: black on grey, no colour and no legend, because there is one series and the number stands beside it. "no results" and no bar for a run with nothing counted.
- "Recent activity" (`ol`, 10): sentences with who and when, for example "Nok moved BUG-1 to in progress", "Nok set TC-1 to failed in Sprint 12", "Nok closed Sprint 12". The time is a `<time datetime>`.
- An answer that arrives after going to another project never shows there.
States: no test cases (link "Write your first test case"), test cases but no run (link "Start your first run"); without a run, bugs and activity show only when there are any; loading, error with Retry.
API: `GET /api/projects/{projectId}/dashboard`.
