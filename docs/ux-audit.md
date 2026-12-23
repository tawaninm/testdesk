# testdesk: UX/UI ship gate audit

An agent that did not build the app wrote this report against commit `ac403ee`. The findings are kept as they were written; the table says what became of them.

**Gate on the audited build: did not pass.** 3 critical and 9 major findings. The gate needs 0 and 0.

## Outcome
All 12 critical and major findings were checked against the code and were true. Each one got a failing test first (`cypress/e2e/ux-audit.cy.ts`; 01 is in `cases.cy.ts`), then the fix, in commit `92d998f`.

| Finding | What the app does now |
|---|---|
| 01 | The dialog says "This cannot be undone. Runs that already have this case keep their copy." The page spec and the glossary say the same. |
| 02 | Unsaved text stays when the session ends, with a dialog to log in again on the spot. "Log out" asks first. |
| 03 | Arrows, Home and End work on the stops themselves, also in a closed run or with the shortcuts off. |
| 04 | The result sign says that nothing was saved and who was first. |
| 05 | "Create bug" saves the note, then opens the form. |
| 06 | The switcher goes back to the project of the page after "Keep editing". |
| 07 | A failed result shows its bugs as links ("BUG-7"), before "Create bug". A bug links to the result it came from (new API fields `RunCase.bugs` and `Bug.runId`). |
| 08 | "Select all" is written out at every width. New run lists the cases of the project, with "Add" and "Add all N". A resting look for the stops that can be picked was not added: it changes the approved look. |
| 09 | New run asks before it drops a name or chosen cases. |
| 10 | Every text and field with Thai in it has `lang="th"`; a test walks through all pages of the Thai sample project. |
| 11 | After logging in the page that was asked for opens. Only pages of this app count. |
| 12 | Owners have "Delete project" on the Members page, with a dialog that names the project. |

**Re-check of 01 to 12 by the same agent, build `310c752`: passed.** 0 critical, 0 major. 11 are fixed. 08 is partly fixed and now minor: a stop that can be picked still looks like a plain dot until it is pointed at. Logging in inside the session dialog was judged from the code and `ux-audit.cy.ts`, because the agent does not type passwords.

The re-check found three new minor points, fixed since: the "Bug created" message covers two result buttons for about 6 seconds after a quick return to the run; the session dialog asks demo users for a password they never typed; after a project could not be deleted, focus leaves the dialog.

Minor findings 15 and 18 went along with 08 and 12.

**Minor round, 2026-12-23:** 13, 14, 16, 17, 19, 20, 21, 23, 24 and 26 are fixed, and so are the three points of the re-check (tests at the end of `cypress/e2e/ux-audit.cy.ts` and in `projects.cy.ts`, `runs.cy.ts`). In 14 the note does not take the focus after Fail, because a second key press would land in it; the key N opens it. Still open: 22 (text at 200% by font size only) and 25 (spacing values off the scale).

## Scope
- Date: 2026-12-23. Build: checkout at `ac403ee`, running at http://localhost:4190.
- Accounts: demo accounts Nok and Mint, through the login buttons. No password was typed.
- Pages: all routes in `web/src/router/index.ts` (14 page states in the English sample, 8 in the Thai sample), at 1280x720 and 375x800. Also 320 px width, and text at 200% (root font size) at 1280 and 375.
- Method: Hallmark audit verb over `web/src`; ux-ui-audit probes (core and ltr on every page, heuristics and perception on the main task screens, routes once, focus after a real Tab); scripted use with Playwright Chromium; reading of the screenshots and page text; comparison with `docs/pages.md`, `glossary.md`, `requirements.md`. Every probe lead was checked by hand.
- Things that change data were done in a project made for this audit, "Audit D2". It is still in the throwaway database (7 or more runs, 1 bug, Mint as member). The two sample projects were not changed.
- Paths below are relative to `web/src/`.

## Counts

| Tool | Critical | Major | Minor |
|---|---|---|---|
| Hallmark audit | 0 | 0 | 3 |
| ux-ui-audit | 3 | 9 | 11 |
| Total | 3 | 9 | 14 |

## Critical

### 01 · critical · case editor, delete dialog · `views/CaseEditorView.vue:926`
**The delete dialog promises a restore that does not exist.**
- Who: anyone deleting a test case. They delete because the text says it is safe.
- Evidence: dialog text, verbatim: `Delete "Delete me" (TC-4)? It can be restored for 30 days.` After the delete: the API answers 404 for the case, its page says "This test case does not exist or has been deleted.", and "restore" appears on none of the Test cases, Dashboard and Members pages. The API contract has no restore operation, and neither `server/src` nor the client has one. The toast "Deleted Delete me" offers only "Dismiss".
- Note: `docs/pages.md:48` asks for this sentence, so the fault starts in the spec.
- Fix: add a restore (Undo in the toast is the smallest version), or change the sentence to "This cannot be undone here." and correct pages.md.

### 02 · critical · all forms · `main.ts:20-28`, `views/CaseEditorView.vue:601`, `bugs/useUnsavedGuard.ts:59`, `views/RunDetailView.vue:672`
**When the session ends, or on "Log out", typed work is thrown away without a word.**
- Who: anyone writing a case when the session runs out. A session lasts a fixed 7 days from login and is not extended by use (`server/src/repositories/authRepository.ts:51`), so it can end in the middle of work.
- Evidence, expired session (cookie removed, then Save on a filled new case): 4 of 4 tries went to `/login` with 0 dialogs and 0 messages. Browser Back returned to `/login`; the text was gone.
- Evidence, "Log out" with an unsaved title: 4 of 4 tries logged out with 0 dialogs. `docs/pages.md:48` says "Leaving with unsaved changes asks first".
- Cause: all three guards let every navigation through when `auth.user` is empty, and the user is cleared before the navigation. The expired session was also run on New bug (4 of 4) and on an unsaved run note (4 of 4), with the same result.
- Fix: on 401 keep the page and show "Your session ended. Log in to save" with the form intact, or keep the draft and return to it after login. Ask the unsaved question before logging out.

### 03 · critical · run detail · `run/RunStops.vue:58`, `views/RunDetailView.vue:606-607` · WCAG 2.2 SC 2.1.1 Keyboard (A)
**In a closed run, a keyboard user can open only one case.**
- Who: keyboard users reading a finished run, and anyone who has turned the shortcuts off.
- Evidence: in the closed run "Sprint 9 regression", Tab and the arrow and End keys reached stop 1 of 12, in 4 of 4 tries; in the Thai closed run 1 of 6. With the mouse, the 7th case opens. In an open run with "Keyboard shortcuts" off, 1 of 4 stops was reached, 4 of 4 tries. With shortcuts on, the arrows work.
- Cause: only the current stop has `tabindex="0"`, the others have `-1`, and the arrow keys are handled by the shortcut handler, which returns at once when the run is closed or shortcuts are off. The notes and "Create bug" of the other cases cannot be reached either.
- Fix: handle the arrow keys inside `RunStops` while a stop has focus, whatever the state of the run or the shortcuts, or give every stop `tabindex="0"`.

## Major

### 04 · major · run detail, conflict · `views/RunDetailView.vue:469, 488, 903-908`
**After a conflict the sign says "passed", but nothing was saved.**
- Who: two testers in one run.
- Evidence: Mint set the case to blocked, then Nok pressed Pass. 5 of 5 tries: the line on the result sign read "... passed. 2 left" (once "1 left") while the case stayed blocked. In the 4 tries where the server was read, it held `blocked`. The true message, "Mint P. set this case to blocked. Choose a result again to save over it.", was below the visible area: top at 776 or 934 px in a 720 px window, and 955 px in an 800 px phone window. In the fifth setup (1440x900) it was at 776 px, behind the sign that starts at 726 px.
- Fix: on conflict replace the line on the sign with the conflict message. Today `announce` corrects it only when another case is open.

### 05 · major · run detail to new bug · `views/RunDetailView.vue:844-895`
**The main path from failure to bug stops at a warning that offers to discard the text the bug needs.**
- Who: every tester who fails a case, types what happened, and presses the primary button "Create bug".
- Evidence: dialog, verbatim: "You have an unsaved note on this run. Leave without saving it?" with "Keep editing" and "Discard". After "Discard" the bug field Actual was `''` and the note was gone. After saving the note first, Actual was "Shows a blank page". Actions besides typing: 4 when you know to save first (Fail, Save note, Create bug, Create bug), 6 on the natural path.
- Fix: let "Create bug" save the note, then open the form.

### 06 · major · header, project switcher · `layouts/AppShell.vue:80-85, 157`
**After "Keep editing" the header names the wrong project.**
- Who: people with two or more projects and an unsaved form.
- Evidence: in "Audit D2" with unsaved text, choose "Coffee pre-order", then "Keep editing". 4 of 4 tries: the URL was still Audit D2 and the switcher showed "Coffee pre-order". The user can save a case believing it goes to the other project.
- Fix: set the select back to the route's project when the navigation is refused.

### 07 · major · run detail and bug detail · `views/RunDetailView.vue:871, 896`, `views/BugDetailView.vue:457-459`
**A failed result and its bug are not linked in either direction.**
- Who: a tester about to report a failure, and a tester verifying a fix.
- Evidence: after a bug was made, the failed case showed "Save note / Next untested / Create bug / 1 bug". The only link was "Create bug"; "1 bug" is plain text with no id. The bug page had 0 links in its main area; "Linked case: Reset the password" is plain text. `requirements.md` gives the problem as "it is hard to see which failed cases already have a bug" and lists "linked result" as a bug field.
- Consequence: to see the bug, the user searches the Bugs list by case title; the primary button invites a duplicate.
- Fix: show "BUG-1" as a link beside the result (`bugIds` is already loaded) and make it the primary action when a bug exists. Link the bug back to its run case; the bug response carries `runCaseId` but no run id, so the API needs one more field.

### 08 · major · test cases, new run · `views/CasesView.vue:319-392`, `views/NewRunView.vue:461-480`
**Nothing shows that cases can be picked for a run, and New run offers only a title search.**
- Who: a first-time user starting a run at 1280 px.
- Evidence: the checkboxes on Test cases look the same at rest as the decorative dots on Bugs (white dot on the line, compared side by side in `shots/_sheet-h.png`). The word "select" appears 0 times in the visible page text at 1280 px; "Select all" shows only on the phone layout. No tooltip. The dot grows on hover, which is the only hint. "Runs" then "New run" says "No cases chosen yet. Search below to add cases.", with no list, no "add all" and no mention of picking on Test cases. Each case needs its own "Add".
- This is about use, not about the Line direction: the target itself is 44x44 px.
- Fix: show the "Select all" label at every width and give the pickable stops a resting look of their own. List the cases in New run before anything is typed.

### 09 · major · new run · `views/NewRunView.vue:362`
**New run throws away the name and the chosen cases without asking.**
- Who: a user who leaves to check a case, which is likely because New run does not show a case's content.
- Evidence: 4 of 4 tries: typed a name, clicked "Test cases", 0 dialogs; after Back the name was `''`. Cases added by search are held only in the page. The case editor, bug forms and run notes all ask first.
- Fix: use the existing unsaved guard here too.

### 10 · major · every page with Thai content · WCAG 2.2 SC 3.1.2 Language of Parts (AA)
**Thai text is marked as English.**
- Who: screen reader users with Thai content; the English voice reads or skips it.
- Evidence: page language is `en`. On the 8 pages of the Thai project, 55 Thai texts and field values had no `lang="th"` and 7 had it; the criterion asks for every passage. The 7 are all on run detail (case title and stop names, `RunDetailView.vue:779, 964`). Without it: the project name in the switcher on every page, run names, steps, preconditions, case and bug titles, tags, activity, form values.
- The probe's own `hasLangAttribute: true` is not a pass: it counts the page's `lang="en"`.
- Fix: use the existing `hasThai` helper in the shared table, field and text parts.

### 11 · major · login · `router/index.ts:143-145`, `views/LoginView.vue:96`
**A link to a case or bug is lost at login.**
- Who: a teammate opening a shared link, and everybody after a session ends.
- Evidence: opening `/projects/.../cases/<id>` logged out led to `/login` with no return path in the address; after login the page was `/projects`. 4 of 4 tries.
- Fix: pass the wanted path to login and go there afterwards. Accept only paths inside the app.

### 12 · major · projects, members · `views/ProjectsView.vue`, `views/MembersView.vue`, `api/client.ts`
**An owner cannot delete a project.**
- Who: owners. Every test or mistaken project stays in the list and the switcher for good.
- Evidence: `requirements.md`, Users and roles: "add or remove members and delete the project". The API has the operation ("Soft-delete a project (owner only)"), and `docs/pages.md` lists it for this screen. The web client has no such call and no page has a control for it.
- Fix: add "Delete project" for owners with a confirm dialog that names the project, or take it out of the requirements.

## Minor

- **13 · Test cases · `CasesView.vue:265-292`.** "Search" does not say that it covers titles only. "TC-5" gives "No case matches" although TC-5 exists; tag "pay" gives none although "payment" exists. Fix: label it "Search titles", or also match the id.
- **14 · Focus.** Focus falls to the page body after Save with the keyboard on a new case (4 of 4), after "Add member" by its button (3 of 3; by Enter in the field it stays), and after opening a run (3 of 3; opening a bug focuses its title). After F in a run, the note was 23 Tab presses away. Fix: focus the title after a page change, keep focus on a button while it saves, and focus the note after Fail.
- **15 · New run in a project without cases · `NewRunView.vue:461-515`.** The search says "No matching cases." and there are 0 links to write one. The Runs page still offers "New run". Fix: link "Write your first test case", as the dashboard does.
- **16 · Projects · column "Open bugs".** It says 3 for Coffee pre-order, but the Bugs filter "open" matches 1 there (BUG-6); the other 2 are "in progress". The dashboard calls the same count "Bugs not fixed yet". Fix: use the dashboard's words.
- **17 · Members · `MembersView.vue:122-153`.** "Remove" acts at once: 0 dialogs and no undo in 4 of 4 tries. Fix: confirm, or offer Undo in the toast.
- **18 · Members · `MembersView.vue:104`.** "No account with this email" does not say what to do. Fix: "No account with this email. Ask them to sign up first."
- **19 · Wording against the glossary.** "run test cycles" (`ProjectsView.vue:126`; glossary: test run). "4 stops on the new run" (`CasesView.vue:392`; glossary: test case; the button beside it says "selected"). "uat" (`NewRunView.vue:10`; glossary: UAT). "This run does not exist or has been deleted." (`RunDetailView.vue:724`): the API has no way to delete a run.
- **20 · New project dialog · `ProjectsView.vue:169`.** It asks for "Description", and no page shows it afterwards. Fix: show it on the dashboard or drop the field.
- **21 · Run detail, "Fails here" · `RunDetailView.vue:531-549`.** It writes "Step 1: " into the note and the case stays "Untested"; 0 buttons appear by the note. This follows the spec, but the label says more than it does. Fix: set Fail as well, or name it "Note this step".
- **22 · Text at 200% by font size only.** At 1280 px the sample run on login overlaps: "Make the window narrow" sits behind the Pass button, and the page is 1339 px wide. At 375 px project pages are 481 to 485 px wide and the nav labels touch. Not counted as a failure of SC 1.4.4 or 1.4.10: 320 px has no sideways scroll, so browser zoom should work. Fix: let the nav wrap and drop fixed positions for the sample's labels.
- **23 · Case editor and bug forms.** Required fields are not marked. An empty Save on a new case shows 3 errors, an empty bug 4. Fix: mark the optional fields, for example "Preconditions (optional)".

### Hallmark
- **24 · side-stripe notice · `views/NewBugView.vue:391`, `views/NewRunView.vue:585`.** `border-left: 4px solid`. `docs/pages.md` says what needs attention is a black plate. Fix: use the `plate` class.
- **25 · values off the spacing scale.** 20 declarations of 6, 10, 14, 18, 22, 28 or 46 px, for example `layouts/AppShell.vue:220` and `run/ResultButtons.vue:40, 42`; the scale in `tokens.json` is 4, 8, 12, 16, 20, 24, 32, 40, 48. Some may be line geometry. Fix: use tokens, or name the geometry values.
- **26 · straight quotes in copy.** `CaseEditorView.vue:926`, `BugDetailView.vue:526`, `ProjectsView.vue:93`, `RunDetailView.vue:407`. Fix: use curly quotes.

## What works
- Contrast: 1678 of 1678 text elements measured on 46 page views (every page at two widths), 0 below the threshold, 0 that could not be judged.
- Focus ring: 18 kinds of control reached with real Tab presses, all 3 px solid at 18.88:1 (3:1 needed). White on black in the selection bar, also 18.88:1.
- Focus not hidden: 0 fully covered controls in 45 Tab stops on a run and 32 on Test cases with the bar open, at both widths (SC 2.4.11).
- No sideways scroll on any page at 1280, 375 and 320 px. All five nav stops fit at 320 px.
- Links: 15 of 15 dashboard links answered 200, none with a shared or misleading target. The app answers 200 for any path, so this proves the server, and the labels were checked by reading.
- One h1 on every page, 0 skipped heading levels, 0 unnamed controls.
- Validation: focus went to the first wrong field in every form tried, each with its own message.
- Keyboard, open run with shortcuts on: a 3-case run was started, given pass, fail with a note, and skip, and its failure reported as BUG-2, all without a mouse. One key per result, and the page moves on by itself. Escape closes a dialog and focus returns to its button.
- Undo works; a failed save says so ("Could not save ... Please try again."); a typed note survives a conflict.
- Bug form from a failure: title, numbered steps, precondition, expected result and saved note were all filled in.
- Bug status: after each of 4 moves focus went to the next button, then to the status.
- Dashboard: at 1280x720 the first run row ends at 501 px, so bugs and latest run show without scrolling, as the spec asks.
- CSV starts with a UTF-8 byte order mark. Toasts covered 0 controls after a case save at both widths, and were gone after 6.5 s.
- The last owner cannot be removed: "Cannot remove the last owner of this project".

### Steps for the central tasks
| Task | Actions besides typing | Fields |
|---|---|---|
| Write a case | 2 (New case, Save) | 3 required |
| Start a run with all cases, from Test cases | 3 (select all, Start run with N, Start run) | 1 |
| Record a result | 1 per case | 0 (note optional) |
| Report a bug from a failure | 4 at best, 6 on the natural path (finding 05) | note |
| Verify a fix, from the bug | 1 (Verify), then Close | 0 |
| See the state of the project | 1 from Projects | 0 |

## What could not be checked
- Wrong password, rate limit message, sign-up and log-in by typing: no password was to be typed.
- A real screen reader, a real phone, Safari and Firefox. Only Chromium was used.
- Lists over 50 rows (paging), and long loading states.
- Real session expiry after 7 days: imitated by removing the cookie.
- A run closed by somebody else during use, and the "Already fixed" and "no longer failed" conflicts: not run.
- Real browser zoom at 200%: judged from the 320 px result and the font-size test.
- Heuristics and perception probe output was used for leads only; it gave no confirmed finding.

## Where to start (impact against effort)
1. 03: arrow keys inside `RunStops`, one component.
2. 01: change one sentence, or add Undo.
3. 04: one more message on the sign.
4. 06: reset the select.
5. 05: save the note on "Create bug".
6. 09 and 02: extend the unsaved guard to New run and Log out, then handle the 401 without leaving the page.
7. 11: return path after login.
8. 10: apply `hasThai` in the shared parts.
9. 08: "Select all" at every width first, then a case list in New run.
10. 07: link the bug from the result first; the way back needs an API field.
11. 12: delete project.
