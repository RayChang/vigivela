# A web dashboard

Status: **the look is agreed, the text is a draft.** On 2026-12-29 the user saw four states of a clickable private page (its link is not kept here), had it changed after each, and ended with "可以 你改得比我想像中的還好". Asked three times and not answered: what exactly a removal deletes and keeps, deciding on the page itself, titles and questions in the owner's language, and a pin that keeps a project's card large. The first three stay as proposed here until the user says otherwise; the pin is not in the design. The departures below change sentences of `docs/`, and those still need the user's agreement. Nothing of the product is built. Version 0.8.0, as the user decided on 2026-12-29 ("dashboard 可以排成 0.8.0"). Branch `feature/web-dashboard`, from `develop` at `6b52726` (0.7.0).

**Tried** means seen in a run on 2026-12-29 (`trials/results.md`), **read** means seen in the code or the documents only.

## What the user asked for (2026-12-29)

1. The service starts a web server with itself, on `127.0.0.1` and a default port of our choice, which the owner can change through `config`.
2. An address without a project's ID shows the list of registered projects. Projects are managed there: removed and added.
3. Removing a project that has orders warns that the project **and all its orders, finished or not, are cleared and cannot be brought back**.
4. Adding is `init`, so the page offers the choices that the CLI offers.
5. A project shows all its orders, labelled by their state, with a filter.
6. Charts: the state of the orders, the completion rate, token usage by model, cost converted, and what else belongs on a dashboard.
7. An order shows its details, every step it went through, and the step it is at.
8. **Most important: when an order waits for a person, one look tells what to do next.**
9. Rich motion with the feeling of a workflow; the look of a Silicon Valley start-up.
10. A React single-page app; the UI library may be Liquid Glass (https://liquidglass.onemorethink.dev/docs/ai).
11. After the first sketch: "方向是對，但介面我還不滿意", with a reference: https://dribbble.com/shots/27587173-Vectra-AI-Dashboard-Workflow (a light workflow editor: a side bar, a dotted canvas, cards joined by rounded lines, a panel at the side, panels below).
12. After the second sketch: "我覺得改得很棒", and: not every page needs the canvas; only an order's page shows one; a project's page has none at its top; the page that needs most work is the list of projects.
13. On adding a project: no proposed folders to pick from, but a chooser as a file field has. Then: "可以 你改得比我想像中的還好".
14. In the chooser, not the word "Git" but where the repository lies, GitHub, GitLab or Bitbucket, with its logo.

## Where this departs from what is written

Each needs the user's agreement, and the sentences of `docs/` change with it.

| Written | Here | Why |
|---|---|---|
| `AGENTS.md`: preserve existing IDs, authorizations, evidence and reports. Step E4 of the plan of 2026-12-18: archive, never delete. The database refuses to delete 15 kinds of row that belong to a project or an order | Removing a project deletes them | The user's own words (3). It stays the only way anything is deleted |
| PRD R03: the CLI and the plugin; a web interface is deferred beyond the first release | A third interface, with the same service, IDs and checks | The first release is out |
| The plan of 2026-12-18: the program's own cost figure is not stored; PRD section 6: a cost that cannot be determined is unknown | The figure is stored and shown as a conversion, never as what was paid | The user asked for a conversion (6). An amount paid stays unknown on a subscription |
| Few dependencies | React, `@ui-sdk` (a beta) and Tailwind CSS, all built into the program | The user's choice of stack (10) |

## The design

### 1. The server in the service

The service listens on `127.0.0.1:8485` ("VGVL" on a phone's keys), never on another address. `vigivela config dashboard port <n>` changes it and `vigivela config dashboard off` turns it off; both are machine settings and take effect at once. A port that is taken does not stop the service: `vigivela dashboard` and `doctor` name the port and the command that changes it. It never moves to another port by itself, as a bookmark would then lead nowhere.

`vigivela dashboard` opens the page, or prints the address where there is no browser. On a server without a screen it also prints the `ssh -L` line for another machine.

The page's files are built first and embedded in the program, so it stays one file and works offline. Tried: 0.7 MB more on 109 MB.

### 2. Who may use it

Orders hold what is in a project, and the page decides in the owner's name. Any program on the machine, and any web site open in the owner's browser, can send a request to a local port. So:

- **A key.** `vigivela dashboard` opens `http://127.0.0.1:8485/#key=…`. The page keeps the key in the browser's storage for that address, takes it out of the address bar, and sends it as a header with each request. Without it the page shows one line: run `vigivela dashboard`. The part of an address after `#` never reaches a server or a log. The browser is started with a small file that only the owner can read and that leads there, as the words of a command are visible to every account of the machine.
- **Not a cookie,** which the first trial used: a browser sends a cookie to every port of `127.0.0.1`, so to the development server of any project too, and two dashboards (this machine's, and another's through SSH) would overwrite each other's.
- The key is its own, in the state directory beside the control token, readable by the owner only and hidden from every walled process as that directory is (spec, "The wall"). It outlasts a restart, so that a bookmark goes on working. `vigivela dashboard --new-key` makes the old one useless.
- The page's own files hold nothing private and need no key. Everything else does, reading included.
- `Host` must be a loopback name, any port, so that SSH forwarding works; a foreign `Origin` is refused; a strict content policy allows the page's own files only. Tried, with the glass drawn and no violation reported.

What is lost against the socket: the kernel names the process behind a socket request, and one the service started never acts for a person. A port gives no such name. With the wall on, the key is out of such a process's reach; **where no wall is in force, the page only reads.**

### 3. One way in for the page and the CLI

The page calls the service's existing requests by their names, with the project's directory and the order's state version, so both get the same checks and the same refusals. A stale click shows the current state. The journal and the events name the interface: `page`, beside `cli` and `plugin`.

New requests, each with its CLI command: `projects.list` (`vigivela projects`), `project.remove` (`vigivela project remove`), `usage.show` (what the charts need; `vigivela numbers` gains the same figures). Only for the page: `directories.list`, the names of the folders in one folder that the owner's account can read; it starts at the owner's home and can go above it.

The page asks every two seconds while it is visible whether anything changed, and reads again only then. No connection stays open, and a restarted service needs nothing.

### 4. When an order waits for a person

Solid orange is used for this and nothing else. On an order's page it is the head of the panel beside the canvas, which opens by itself: how long the order has waited, **the next step as a sentence**, why, and below it the control that does it, then who acts next. On the canvas the card of the step that waits is the only orange one, and the line into it stands still. On a project's page, and above the list of projects, one orange strip for each order that waits says the same in short, with one button that leads to the control. No project gets orange as its own colour. The side bar counts what waits over all projects, and the browser tab's title carries the number too.

| The order waits for | The next step says | On the page |
|---|---|---|
| An answer | Choose an answer, and it goes on | The question; the choices, the agent's own proposal marked; a field for words of one's own |
| Approval of an order or of a change to it | Read the order and let it start / agree to the change | What will be done and how it is proved; for a change, only what differs and why. Approve, or return with a reason |
| A judgment | Try it, and say whether it is right | Each point a person judges, how to try it. Right, or wrong with what was seen |
| Taking the work in | Take the result into the main line | What came out, the branch. Take in, or return |
| The merge of its request | Merge the request on GitHub | A link to the request, by the address the service recorded |
| A decision on a stop | Choose how it goes on | What stopped it, what was tried, the options of the existing `Brief`, the recommended one first |
| A login | Log in again, in a terminal | The command to copy. It needs a real terminal |

An order that waits for something else, such as the end of a subscription's limit, is not orange: it is blue, with the time it goes on.

Choices need one addition. Today the agent gives a question and one free text of what answer it expects. It may add `choices`: two to four short answers, and which it recommends. Where it gives none, the page shows the free text and the field. The choices are the agent's words; the service adds none.

One look also needs the owner's language. Orders are written in English, and so are their questions. The agent that drafts an order may add a short title, and the one that asks a question the question and its choices, in the language the owner has set; the page shows those and keeps the original one click away. Where they are missing it shows the original. **This is ours, not the user's: it waits for their word.**

### 5. The pages

Every page has the same frame: a side bar (what waits for you, all projects, each project with its count, dark mode, whether the service runs and at which address), a head that says where one is, and the main part. The main part of an order's page, and of no other (the user, 12), is a **canvas**: a dotted ground with cards joined by rounded lines, which can be dragged, zoomed, shown whole, or moved to the step at work. It is a picture of what is so; nothing on it can be rearranged or wired, as an order's steps are not the owner's to wire.

**All projects** (`/`). A list, not a canvas. On top the orange strips, one for each order that waits, or nothing. Then how many projects, orders, how many are at work and how many wait. Then the projects, sorted by who needs a look: waiting, running, with orders, without. A project's size says whether something goes on in it:

- With open orders it takes the whole width. Its head has the name, the path, who does the work, where results go, and "remove". On the left each open order with its state, its title, since when, its tokens, and its six steps as one line with the step it is at. On the right every order as one bar, in the order they were placed: the colour is the result, the height the tokens; below it the counts, the completion rate, tokens and cost.
- Without open orders it is a small card with its last order and the totals; without any order it says how the first one is placed.

The last field adds a project.

**A project** (`/p/<project>`), "orders": the orange strip where one waits; the state of the orders, the completion rate, tokens by day, cost; then all orders, with state labels, filter and search, and six small bars for how far each came. No canvas. That orders belong to one series, or that one depends on another, is said in their rows. The state labels are five: needs you, running, done, failed, cancelled. The word for a finer state (waiting for a limit, queued behind another) stands in the row. "Usage and cost" is the second tab. Where the model of an order was not recorded, as in orders before that was kept, the page says so and shows no cost. A project without orders shows the three steps to its first one.

**An order** (`/p/<project>/o/<order>`). Six cards, one for each step: draft, cross-check, work, review, delivery, merge, each with its state, its time, how often it ran. A dashed line from review back to work carries the times it was sent back. The project's checks and the second reader hang below the review, each with its result. A click on a card shows that step's records in the panel at the side. Below: every step from the recorded events with its time; the points of the review, with what was run told apart from what was compared and what was only read; usage; the request; the report. There is no percentage within a step, as nothing measures one: the page says since when, which attempt, and which checks the worker has run so far.

### 6. The figures

| Figure | What it is |
|---|---|
| Completion rate | Orders that succeeded, of all that closed; the failed and the cancelled are named beside it |
| Accepted at the first review | Of the orders reviewed, those never sent back |
| Tokens | By day, stacked by model; by step (draft, cross-check, work, again, review); a table by model with new input, output, cache read and cache written |
| Cost converted | At the provider's list prices. Beside it, always: a conversion, not a bill |
| `numbers` | The agreed figures: finished without a person, and with no fault found since |

Claude Code reports a cost for each model, and how much of the cache was written for 5 minutes and for 1 hour (read, in the probe of 2026-12-19). Both are recorded from now on. Where a program reports none, and for the orders before, a small dated price table in the code converts; the kind of cache writing is not known there, so the result is a range. A model that is not in the table stays unknown and is named, never counted as nothing.

Charts follow the rules the sketch was made by: one axis, a colour belongs to a model and not to its rank, state colours come with an icon and a word, a table beside each chart.

### 7. Adding a project

One page, not a canvas and not a row of steps. First the folder, through a button that opens a chooser, as a file field does (the user: "我不要用選的，直接使用 file 的表單讓使用者選擇目錄"). The chooser is our own: the browser's gives a page the folder's name and the contents of its files, never its path (`trials/results.md`, 10), and it shows the machine of the browser, which need not be the one the service runs on. Ours shows the folders of the service's machine and says so: names only, no files, hidden folders left out; a click marks one, a double click or the arrow opens it; which are registered already is said beside the name, and a registered one cannot be chosen again. Beside a folder with Git stands the mark and the name of the place its remote lies at: GitHub, GitLab, Bitbucket (the user's wish, 14); another host has the mark of Git and its name, and one without a remote says so. The place is read from the repository's own settings, with the rules the code has (`serviceOf`, then `guessedService` for a host of a company's own), without the network and without a call to it. Bitbucket is recognized for the mark and for the words only: Vigivela pushes the branch there and the owner opens the request, as with every service but GitHub and GitLab, and `init` need not ask which service it is. The same mark stands with the way of delivery and on a project's card. The marks keep their own colours, so GitLab's is not a sign that something waits; they come from Simple Icons (CC0) as four shapes in the page, not as a dependency. The list is a request like every other, so it needs the key. The service then looks into the folder, and the other five answers fill in with what `init` proposes: the documents the agent reads first; where results go (a request, a branch, the folder), with the main line, the remote and the service it found; which agent and who pays; what Vigivela does by itself; and whether it may look for the project's checks and try them. Whoever agrees picks a folder and presses the button; everything can be changed first. The panel at the side shows the preview that `init` shows, and nothing is registered before the button there. A login, and a Git repository that is not there yet, are said with the command to type.

### 8. Removing a project

The warning counts: *n* orders, of which *m* are not finished, are cleared for good, with their reports, usage and records; the project's folder, its code, its branches and its open requests stay. Where there are orders, a slider pulled to its end confirms; a click alone never does. A project without orders is only unregistered. In the CLI, the owner types the project's name.

1. New work for the project stops, and its open orders are cancelled in the usual way. Their processes have ended before anything is deleted. An act towards a remote whose outcome is not known yet is settled first; if it cannot be, the removal stops and says so.
2. One transaction deletes every row that belongs to the project or its orders, the journal's too, since those hold the owner's answers. A migration changes each of the 15 guards from "never" to "only while this project's removal is under way", which that same transaction sets and clears. Then the space is given back (`VACUUM`), so that the text is not left in the file.
3. The copies kept beside the database go too. A step that fails here is tried again when the service starts.
4. One line stays in the journal: which account removed a project, when, and how many orders. Not the name, not the path.

A test creates a project with every kind of record, removes it, and looks in **every** table and in the file for what is left; a table added later without a rule for removal fails that test.

### 9. Look and motion

Light by default, as the reference is, with a dark theme behind a switch. The ground is pale grey, the main part a white sheet with round corners. Blue moves, orange is "you", green and red are results and always come with an icon and a word. From the reference come the frame, the panels with a tinted head and the panel at the side, and on an order's page the dotted canvas, its cards, the rounded lines and the floating bar; its name, logo, icons and drawings do not.

Glass is on controls that float or move (tabs, filter, the bar on the canvas, dialogs, the slider), as the library's own rules say.

Motion shows something. In the list of projects a light runs along an order's line of steps to the step at work, bars grow, and the strip that waits catches the eye. On the canvas cards come in along the flow and the lines draw themselves; dots run on the lines where work is under way; a light goes round the card at work; the line into a card that waits crawls, and the card pulses; an order that moves on hands the light to its next card; the checks tick off one by one; the canvas glides when it changes; figures count to their value. With reduced motion set, all of it stands still and nothing is lost.

The page stays open for hours, so motion has a budget: only position, scale and opacity move, on small areas; nothing moves where nothing is at work or waits, nor in a tab that is not seen. What moves without a pause costs most, however small it is: an arrow that swayed all the time took as much as the rest of its page (`trials/results.md`, 9). So a movement rests between two beats. The order's page of the sketch is still heavy where a processor draws it; slice 7 measures it on the Mac and on a machine without a graphics card, where the page falls back to still lines.

From 360 px up. On a narrow screen the side bar becomes a drawer, an order's line of steps names only the step it is at, the canvas becomes a column of cards from top to bottom, and the panel with the next step comes first.

The canvas is about a hundred lines of our own. A graph library is not needed: the places of the cards are known, and nothing is edited.

English and Traditional Chinese, by the browser's language, with a switch. The words of an order and of a question stay as they were written.

## Dependencies

`react`, `react-dom` and `@ui-sdk/core` and `@ui-sdk/react` (Apache-2.0, pinned: a beta), `tailwindcss` for the build; the Liquid Glass files (MIT) are copied in unchanged with their notice, and what we need different goes through their props. The library is two months old, has one maintainer and calls itself a beta. So it is used behind a thin layer of our own names: if it has to go, the controls lose their glass and nothing else changes. Geist (OFL) is embedded; Chinese uses the system's font, as a Chinese one weighs several MB.

## Order of work

One branch and one release; each slice is usable by itself.

1. The server, the key, the setting, `vigivela dashboard`, `doctor`; the list of projects, read only.
2. The frame, and the canvas of an order; a project's orders with labels and filter; an order's steps; the checks for changes.
3. What waits for a person, all seven kinds, `choices`, and the title and the question in the owner's language.
4. Usage by model, cost, charts.
5. Adding a project.
6. Removing one.
7. Motion, phone, dark theme, both languages, the Mac; `docs/`, README, the skill.

Tests: rules and figures as unit tests; the server's refusals and the removal against a real service and database; in a real browser one walk only: answer a waiting order and see it go on. No test uses the network.

## Not in this version

- A page for all machines at once: each service shows its own projects.
- Reaching it over the network without SSH.
- Placing or editing an order: orders come from a conversation (0.4.0).
- How far the agent is within a step (step E3).
- Lessons and rules (decision 15 of `tasks/2026-12-23-direction/todo.md`): there are none yet.
- Starting with the machine: 0.9.0. After a reboot the page is there from the first `vigivela` command on.

## Not known yet

- Whether the program with the page builds and runs on the Mac, and with Bun 1.3.14: only Bun 1.4.5 on Linux was tried.
- Whether a walled process can reach the port at all, on Linux or on the Mac. The key protects either way; slice 1 tries it.
- How the glass behaves on a weak graphics card. The library falls back to plain CSS (read).
- How the list of projects reads with many open orders. The sketch shows two in one project; from the sixth on, a project's card names the rest as a number that leads to its page. Several strips at once are not drawn either.
