# A web dashboard

Status: **draft, waiting for the user's word** on the look (a clickable sketch, a private page whose link is not kept here) and on the departures below. Nothing of the product is built. Version 0.8.0, as the user decided on 2026-12-29 ("dashboard 可以排成 0.8.0"). Branch `feature/web-dashboard`, from `develop` at `6b52726` (0.7.0).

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

New requests, each with its CLI command: `projects.list` (`vigivela projects`), `project.remove` (`vigivela project remove`), `usage.show` (what the charts need; `vigivela numbers` gains the same figures). Only for the page: `directories.list`, the folders under the owner's home.

The page asks every two seconds while it is visible whether anything changed, and reads again only then. No connection stays open, and a restarted service needs nothing.

### 4. When an order waits for a person

The one large bright area on a dark page: solid orange, first on the project's page and on the order's. It says how long the order has waited, **the next step as a sentence**, and holds the control that does it. After that it says who acts next. In the list of projects the same orange marks the project, and the title counts the orders that wait. The browser tab's title carries the number too.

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

### 5. The three pages

**Projects** (`/`). Each with its path, the orders that wait and run, and how many there are. Add, and remove.

**A project** (`/p/<project>`). From the top: what waits; the line that every order travels (draft, cross-check, work, review, delivery, your merge, done) with the open orders on it; four figures; charts; the orders, with state labels, filter and search. The state labels are five: needs you, running, done, failed, cancelled. The word for a finer state (waiting for a limit, queued behind another) stands in the row.

**An order** (`/p/<project>/o/<order>`). What waits; the line with the time spent at each step and the times it was sent back; every step from the recorded events with its time; the points of the review, with what was run told apart from what was only read; usage; the request; the report. There is no percentage within a step, as nothing measures one: the page says since when, and which attempt.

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

A dialog in steps, each with the answer that `init` proposes already chosen: the folder; the documents the agent reads first; where results go (a request, a branch, the folder), with the main line, the remote and the service it found; which agent and who pays; what Vigivela does by itself; and last, whether it may look for the project's checks and try them. It shows the preview that `init` shows, and nothing is registered before the last step. A login, and a Git repository that is not there yet, are said with the command to type.

### 8. Removing a project

The warning counts: *n* orders, of which *m* are not finished, are cleared for good, with their reports, usage and records; the project's folder, its code, its branches and its open requests stay. Where there are orders, a slider pulled to its end confirms; a click alone never does. A project without orders is only unregistered. In the CLI, the owner types the project's name.

1. New work for the project stops, and its open orders are cancelled in the usual way. Their processes have ended before anything is deleted. An act towards a remote whose outcome is not known yet is settled first; if it cannot be, the removal stops and says so.
2. One transaction deletes every row that belongs to the project or its orders, the journal's too, since those hold the owner's answers. A migration changes each of the 15 guards from "never" to "only while this project's removal is under way", which that same transaction sets and clears. Then the space is given back (`VACUUM`), so that the text is not left in the file.
3. The copies kept beside the database go too. A step that fails here is tried again when the service starts.
4. One line stays in the journal: which account removed a project, when, and how many orders. Not the name, not the path.

A test creates a project with every kind of record, removes it, and looks in **every** table and in the file for what is left; a table added later without a rule for removal fails that test.

### 9. Look and motion

Near-black, one blue for what moves, orange only for "you". Glass is on controls alone (buttons, tabs, search, dialogs), as the library's own rules say. Motion shows something: particles run along the line as far as the orders are, the current step pulses, an order that moves on glides to its next step, a new order comes in from above, figures count to their new value. With reduced motion set, all of it stands still and nothing is lost. The page works from 360 px up.

English and Traditional Chinese, by the browser's language, with a switch. The words of an order and of a question stay as they were written.

## Dependencies

`react`, `react-dom` and `@ui-sdk/core` and `@ui-sdk/react` (Apache-2.0, pinned: a beta), `tailwindcss` for the build; the Liquid Glass files (MIT) are copied in unchanged with their notice, and what we need different goes through their props. The library is two months old, has one maintainer and calls itself a beta. So it is used behind a thin layer of our own names: if it has to go, the controls lose their glass and nothing else changes. Geist (OFL) is embedded; Chinese uses the system's font, as a Chinese one weighs several MB.

## Order of work

One branch and one release; each slice is usable by itself.

1. The server, the key, the setting, `vigivela dashboard`, `doctor`; the list of projects, read only.
2. A project's orders with labels and filter; an order's steps; the checks for changes.
3. What waits for a person, all seven kinds, and `choices`.
4. Usage by model, cost, charts.
5. Adding a project.
6. Removing one.
7. Motion, phone, both languages, the Mac; `docs/`, README, the skill.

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
