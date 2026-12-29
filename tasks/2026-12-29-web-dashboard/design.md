# A web dashboard

Status: **agreed by the user on 2026-12-29**, and built as 0.8.0 (`todo.md`). On 2026-12-29 the user saw four states of a clickable private page (its link is not kept here), had it changed after each, and ended with "可以 你改得比我想像中的還好". Later that day they settled three points as proposed ("前三項照建議定案"): a removal deletes the records and keeps one line, the page is a way in like the CLI and takes decisions, and cost is shown as a conversion only. Titles and questions in the owner's language followed the same day ("訂單標題和 AI 的問題可以附中文"); a pin that keeps a project's card large was offered, not answered, and is not in the design. A fresh agent then checked the text against the user's words and the code; its twelve corrections were looked up in the code and are worked in (`check.md`). Nothing of the product is built. Version 0.8.0, as the user decided on 2026-12-29 ("dashboard 可以排成 0.8.0"). Branch `feature/web-dashboard`, from `develop` at `6b52726` (0.7.0).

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
15. On the way of delivery, looking at the machine first: "交付方式我還要能夠先查看電腦裡是否已經安裝好了 gh 或 glab 如果有偵測到預設使用 如果沒有那就顯示提示建議使用者安裝(附上安裝說明頁-另開)".

## Where this departs from what is written

The first three were agreed on 2026-12-29, the fourth is the user's own choice, the fifth their own words of that day (15).

| Written | Here | Why |
|---|---|---|
| Specification: an entry of the journal "is never changed or deleted". Step E4 of the plan of 2026-12-18: archive, never delete. The database refuses to delete 15 kinds of row that belong to a project or an order | Removing a project deletes them | The user's own words (3). It stays the only way the records of an order are deleted. `AGENTS.md` asks that a migration preserves them, and it does |
| PRD R03: the CLI and the plugin; a web interface is deferred beyond the first release | A third interface, with the same service, IDs and checks | The first release is out |
| The plan of 2026-12-18: the program's own cost figure is not stored; PRD section 6: a cost that cannot be determined is unknown | The figure is stored and shown as a conversion, never as what was paid | The user asked for a conversion (6). An amount paid stays unknown on a subscription |
| Specification, "The request": `gh` and `glab` are used only where the owner names them (the user, 2026-12-23) | Proposed at `init` and on the page where this machine has the one that fits and it is logged in; the owner sees it before agreeing and can take plain git | The user's own words (15) |
| Few dependencies | React, `@ui-sdk` (a beta) and Tailwind CSS, all built into the program | The user's choice of stack (10) |

## The design

### 1. The server in the service

The service listens on `127.0.0.1:8485` ("VGVL" on a phone's keys), never on another address. `vigivela config dashboard port <n>` changes it and `vigivela config dashboard off` turns it off; both are machine settings and take effect at once. A port that is taken does not stop the service: `vigivela dashboard` and `doctor` name the port and the command that changes it. It never moves to another port by itself, as a bookmark would then lead nowhere.

`vigivela dashboard` opens the page, or prints the address where there is no browser. On a server without a screen it also prints the `ssh -L` line for another machine.

The page's files are built first and embedded in the program, so it stays one file and works offline. Tried: 0.7 MB more on 109 MB.

### 2. Who may use it

Orders hold what is in a project, and the page decides in the owner's name. Any program on the machine, and any web site open in the owner's browser, can send a request to a local port. So:

- **A key that lives as long as the service holds the port.** The service makes it when it opens the port and keeps it in memory only: no file holds it, and it ends when the service stops, when the page is turned off and when the port changes. A browser gives what a page stored to whatever answers at the same address later, so a key that outlives the service could be read by another program that takes the port. This one is worthless by then.
- **How the browser gets it.** `vigivela dashboard` asks the service over the socket, as every act of a person does, so a process the service started is refused there too. The answer is a ticket that works once, for ten minutes. The browser opens `http://127.0.0.1:8485/#ticket=…`, exchanges it for the key, keeps the key in its storage for that address, takes the ticket out of the address bar and sends the key as a header with each request. The part of an address after `#` never reaches a server or a log. The browser is started with a small file that only the owner can read and that leads there, as the words of a command are visible to every account of the machine; the file is removed afterwards.
- **What that costs:** a bookmark works until the service starts again, after an update or a restart of the machine. Then the page shows one line: run `vigivela dashboard`.
- **Not a cookie,** which the first trial used: a browser sends a cookie to every port of `127.0.0.1`, so to the development server of any project too.
- **The page can ask for what it uses and for nothing else.** The port has its own list of requests: reading, the decisions on an order, adding, removing. Stopping the service, the settings of the machine, keys and logins are not on it, whatever is presented. `directories.list` is on this list only, so the socket, where reading needs no token, does not answer it.
- The page's own files hold nothing private and need no key. Everything else does, reading included.
- `Host` must be a loopback name, any port, so that SSH forwarding works; an `Origin` other than that same host and port is refused; a strict content policy allows the page's own files only and no frame around it. Tried but for the origin's port, with the glass drawn and no violation reported.

What is lost against the socket: the kernel names the process behind a socket request, and one the service started never acts for a person. A port gives no such name. A process behind the wall is shown neither the socket nor the owner's home directory, where a browser keeps its files (spec, "Walls"). One without a wall, such as the owner's own notify program, gets no ticket; that it reads the key out of the browser's files on the disk is the loss that stays, and it is the same for any program the owner runs. **Where no wall is in force, the page only reads,** as there the agent itself is such a process.

### 3. One way in for the page and the CLI

The page calls the service's existing requests by their names, with the order's state version, so both get the same checks and the same refusals. A stale click shows the current state. The journal and the events name the interface: `page`, beside `cli` and `plugin`.

Today a request names a project by a directory, which has to exist. The page and `project.remove` name it by its ID, so that a project whose folder was moved or deleted can still be seen and removed; the page says that the folder is gone.

New requests, each with its CLI command: `projects.list` (`vigivela projects`), `project.remove` (`vigivela project remove`), `usage.show` (what the charts need; `vigivela numbers` gains the same figures). Only for the page: `directories.list`, the names of the folders in one folder that the owner's account can read; it starts at the owner's home and can go above it.

The page asks every two seconds while it is visible whether anything changed (`changes.since`, a new request for the page only), and reads again only then. No connection stays open, and a restarted service needs nothing.

### 4. When an order waits for a person

An order waits for a person when the service says that its next step is theirs (`waitsForOwner` in `src/core/words.ts`), the rule `vigivela status` and the notices already use. The page adds no rule of its own, and a result that is ready to be merged is one of these cases.

Solid orange is used for this and nothing else. On an order's page it is the head of the panel beside the canvas, which opens by itself: how long the order has waited, **the next step as a sentence**, why, and below it the control that does it, then who acts next. On the canvas the card of the step that waits is the only orange one, and the line into it stands still. On a project's page, and above the list of projects, one orange strip for each order that waits says the same in short, with one button that leads to the control. No project gets orange as its own colour. The side bar counts what waits over all projects, and the browser tab's title carries the number too.

| The order waits for | The next step says | On the page |
|---|---|---|
| An answer | Choose an answer, and it goes on | The question; the choices, the agent's own proposal marked; a field for words of one's own |
| Approval of an order or of a change to it | Read the order and let it start / agree to the change | What will be done and how it is proved; for a change, only what differs and why. Approve, or return with a reason |
| A judgment | Try it, and say whether it is right | Each point a person judges, how to try it. Right, or wrong with what was seen |
| Taking the work in | Take the result into the main line | What came out, the branch. Take in, or return |
| Its request | Merge it at the place it lies, named; where Vigivela could only push, open it first | A link to the request or to the form that opens it, by the address the service recorded |
| A decision on a stop | Choose how it goes on | What stopped it, what was tried, the options of the existing `Brief`, the recommended one first |
| A login | Log in again, in a terminal | The command to copy. It needs a real terminal |
| Its series (`series_look`, `series_held`) | Look at what is done so far and let the rest go on / an order before it ended without a result: go on all the same, or cancel the rest | The series with what each order came to; both answers |
| Who works it (no agent chosen, or approved for another one) | Choose who works it / approve it for the one chosen now | The command to copy where it is a setting of the machine, else the control |

The seven of the sketch are the first seven rows. Sending the result has its own ways to stop: the login is refused, the remote does not let the branch in, it may hold a secret, it clashes with the main line, its branch is gone at the remote. Each gets its own sentence and says what helps; they are drawn like the fifth and the seventh row. **Every cause the code knows has a sentence, and a test goes through the lists of the code and fails for one without.** A cause the page does not know, from a newer service, shows the service's own words and the command that `status` names, never an empty box.

An audit asks the owner to look at a closed order. Nothing stands still there, so it is a quiet line on the project's page, not orange.

An order that waits for something else, such as the end of a subscription's limit, is not orange: it is blue, with the time it goes on.

Choices need one addition. Today the agent gives a question and one free text of what answer it expects. It may add `choices`: two to four short answers, and which it recommends. Where it gives none, the page shows the free text and the field. The choices are the agent's words; the service adds none.

One look also needs the owner's language. A draft already has a title, and a question is already asked in the language of the request; both are English because the skill sends every request in English, as the user decided for 0.4.0. So a setting is needed that does not exist: `vigivela config language <language>`, one for the machine, which the page's own language switch sets too. Where it is set, the agent that drafts gives the title, and the one that asks gives the question and its choices, in that language as well; the page shows those and keeps the original one click away. Where they are missing it shows the original. The user agreed on 2026-12-29.

### 5. The pages

Every page has the same frame: a side bar (what waits for you, all projects, each project with its count, dark mode, whether the service runs and at which address), a head that says where one is, and the main part. The main part of an order's page, and of no other (the user, 12), is a **canvas**: a dotted ground with cards joined by rounded lines, which can be dragged, zoomed, shown whole, or moved to the step at work. It is a picture of what is so; nothing on it can be rearranged or wired, as an order's steps are not the owner's to wire.

**All projects** (`/`). A list, not a canvas. On top the orange strips, one for each order that waits, or nothing. Then how many projects, orders, how many are at work and how many wait. Then the projects, sorted by who needs a look: waiting, running, with orders, without. A project's size says whether something goes on in it:

- With open orders it takes the whole width. Its head has the name, the path, who does the work, where results go, and "remove". On the left each open order with its state, its title, since when, its tokens, and its six steps as one line with the step it is at. On the right every order as one bar, in the order they were placed: the colour is the result, the height the tokens; below it the counts, the completion rate, tokens and cost.
- Without open orders it is a small card with its last order and the totals; without any order it says how the first one is placed.

The last field adds a project.

**This machine** (`/machine`; the user, 2026-12-29: whether `setup` belongs on the page, and "好" to this). What `doctor` says of the machine, in four groups: the wall, the AI, telling you, the service and the page. It only looks. Each finding that needs something has the command to copy, and a button looks again. Setting up, signing in and naming keys stay in the terminal: a sign-in runs the agent's own program there. The box at the foot of the side bar leads here and says how many things are to be put right. In Chinese each finding is said in a sentence of the page's own, by its name (`MACHINE_FINDINGS`), with the service's words one click away; the types see to it that none is missing. On a machine that was never set up, the list of projects says so on top, with `vigivela setup`.

**A project** (`/p/<project>`), "orders": the orange strip where one waits; the state of the orders, the completion rate, tokens by day, cost; then all orders, with state labels, filter and search, and six small bars for how far each came. No canvas. That orders belong to one series, or that one depends on another, is said in their rows. The state labels are five: needs you, running, done, failed, cancelled. The word for a finer state (waiting for a limit, queued behind another) stands in the row. "Usage and cost" is the second tab. Where the model of an order was not recorded, as in orders before that was kept, the page says so and shows no cost. A project without orders shows the three steps to its first one.

**An order** (`/p/<project>/o/<order>`). Six cards, one for each step: draft, cross-check, work, review, delivery, merge, each with its state, its time, how often it ran. A dashed line from review back to work carries the times it was sent back. The project's checks and the second reader hang below the review, each with its result. A click on a card shows that step's records in the panel at the side. Below: every step from the recorded events with its time; the points of the review, with what was run told apart from what was compared and what was only read; usage; the request; the report. There is no percentage within a step, as nothing measures one: the page says since when, which attempt, and which checks the worker has run so far.

### 6. The figures

| Figure | What it is |
|---|---|
| Completion rate | Orders that succeeded, of all that closed; the failed and the cancelled are named beside it |
| Accepted at the first review | Of the orders reviewed, those never sent back |
| Tokens | By day, stacked by model; by step (draft, cross-check, work, again, review, and the rest: settling a disagreement, a stop, a login's renewal); a table by model with new input, output, cache read and cache written |
| Cost converted | At the provider's list prices. Beside it, always: a conversion, not a bill |
| `numbers` | The agreed figures: finished without a person, and with no fault found since |

Claude Code reports a cost for each model, and how much of the cache was written for 5 minutes and for 1 hour (read, in the probe of 2026-12-19). Both are recorded from now on. Where a program reports none, and for the orders before, a small dated price table in the code converts; the kind of cache writing is not known there, so the result is a range. A model that is not in the table stays unknown and is named, never counted as nothing.

Charts follow the rules the sketch was made by: one axis, a colour belongs to a model and not to its rank, state colours come with an icon and a word, a table beside each chart.

### 7. Adding a project

One page, not a canvas and not a row of steps. First the folder, through a button that opens a chooser, as a file field does (the user: "我不要用選的，直接使用 file 的表單讓使用者選擇目錄"). The chooser is our own: the browser's gives a page the folder's name and the contents of its files, never its path (`trials/results.md`, 10), and it shows the machine of the browser, which need not be the one the service runs on. Ours shows the folders of the service's machine and says so: names only, no files, hidden folders left out; a click marks one, a double click or the arrow opens it; which are registered already is said beside the name, and a registered one cannot be chosen again. Beside a folder with Git stands the mark and the name of the place its remote lies at: GitHub, GitLab, Bitbucket (the user's wish, 14); another host has the mark of Git and its name, and one without a remote says so. The place is read from the repository's own settings, with the rules the code has (`serviceOf`, then `guessedService` for a host of a company's own), without the network and without a call to it. Bitbucket is recognized for the mark and for the words only: Vigivela pushes the branch there and the owner opens the request, as with every service but GitHub and GitLab, and `init` need not ask which service it is. The same mark stands with the way of delivery and on a project's card. The marks keep their own colours, so GitLab's is not a sign that something waits; they come from Simple Icons (CC0) as four shapes in the page, not as a dependency. The list is a request like every other, so it needs the key. The service then looks into the folder, and the other answers fill in with what `init` proposes: the documents the agent reads first; where results go (a request, a branch, the folder), with the main line, the remote and the service it found, each to be changed, and a question which service it is where the address does not say; the command that starts the project's page, where it has one; which agent and who pays; what Vigivela does by itself; and whether it may look for the project's checks and try them. Whoever agrees picks a folder and presses the button; everything can be changed first. The panel at the side shows the preview that `init` shows, and nothing is registered before the button there. Documents can be left out and others added. Where the folder has no Git repository, or one without a commit, the page offers what `init` offers: make one here, with what is here now as its first commit. It is proposed and not done before the button; without it the result goes straight into the folder. Adding a project never asks for a login: one belongs to the machine and serves every project. So each agent is shown with its state, logged in or not; one that is not cannot be chosen, and the page names the command (`vigivela login`, or `vigivela setup` on a machine that was never set up) and looks again when it comes to the front. The first login is part of `vigivela setup`, the one step that is done once on a new machine, in a terminal; on a machine where that was never done, the list of projects says so at its top with the command, before anything else. Without any login the project can be added all the same, as with `init`: its orders are saved and wait until an agent is chosen.

**What requests are made with.** Where the remote is at GitHub or GitLab, the service looks for the program that fits, `gh` or `glab`, on its own `PATH`, and asks it whether it is logged in at that host. A program that fits is one that can do the work later too, so the trial that `config delivery` makes today decides, not the mere file:

| Found | What is proposed | What the page says |
|---|---|---|
| Installed and logged in | That program | That it is used because it is there; a button takes plain git instead |
| Installed, not logged in | Plain git | The command to log in (`gh auth login`), and to look again |
| Not installed | Plain git | A recommendation, what it would add, that it works without, a link to the program's own install page in a new tab (`https://github.com/cli/cli#installation`, `https://docs.gitlab.com/cli/`), and to look again |

What it adds differs, and the page says it as it is: with git alone the owner sends the request at GitHub from a page that is filled in already, while GitLab opens it by the push; with either program a request that was closed there is noticed, and one of a cancelled order is closed. Where the folder has no remote yet, both programs are listed with their state and the same links, as neither is needed. For Bitbucket and others there is no program, and nothing is said. The page looks again when it comes to the front and at the button. `vigivela init` proposes by the same rule and prints the same advice, with the address. Projects that exist keep what they have. Vigivela installs nothing and logs in nowhere.

### 8. Removing a project

The warning counts: *n* orders, of which *m* are not finished, are cleared for good, with their reports, usage and records. The project's folder, its code, its branches and its requests at the remote stay, the open ones too: removing changes nothing outside this machine. Where results hold files that Git ignores, taken in or still waiting to be, those lie only in Vigivela's own directory; the warning says how many and where, as they go too. Where there are orders, a slider pulled to its end confirms; a click alone never does. A project without orders is only unregistered. In the CLI, the owner types the project's name; without orders a yes is enough. A request counts as open where the service knows of one and of nothing that ended it; those of a series share one.

1. **Stop.** The project is marked as being removed, in a row that lasts until the end; step 2 adds the IDs and the paths that step 3 needs. From then on nothing starts for it: no order, no trial of its checks, no replay of its known-bad cases. What runs is ended and has ended before anything is deleted. This is not `order.cancel`: that one refuses an order that belongs to a series, and closes the request at the remote. What is under way towards a remote or into the main line may end first, for 90 seconds, and is written down; an order that is being placed at that moment is refused, since the owner agreed to a number, and so is one that comes to be written only after the removal. If it does not end, the removal stops and says so, and the mark is taken away. Nothing new is sent meanwhile.
2. **Delete the rows,** in one transaction. Those found by the project's or an order's ID, the journal's too, since they hold the owner's answers; and those that are not found that way:
   - the engine's checkpoints (`lg_checkpoints`, `lg_writes`), whose key only begins with the order's ID;
   - the calls of a replay, found through `canary_runs` before those go. A replay that tried an evaluator for the whole machine is kept under the project whose order it was made for, and that column cannot be empty: it goes too, and the trial is made again when it is next needed;
   - the texts of calls (`call_texts`), which are shared: only those that no call refers to any more, last;
   - `notices` before the orders they refer to.

   A migration changes each of the 14 guards of a project's rows from "never" to "only for the project whose removal is under way", by the mark of step 1; a project without orders needs three of them too. The guard of the shared texts stays as it is: it lets go of what no call names. No guard against changing a row is touched. Then, outside the transaction, the space is given back and the write-ahead log emptied (`VACUUM`, `wal_checkpoint(TRUNCATE)`), so that the text is in neither file.
3. **Remove the files:** the orders' worktrees, through git, so that the project's repository does not go on listing them; the files beside them (`orders/<id>`), the work copies, the copies from before, the replay cases. Only paths inside the state directory, each worked out from an ID; one that is a link is removed as the link it is. What fails is tried again when the service starts, from the row of step 1, which goes last. A service that ended in between carries the whole removal out at its next start, from the same row.
4. **What stays:** one line in the journal: which account removed a project, when, and how many orders. Not the name, not the path. An entry that never belonged to the project, such as an `init` that was refused before it registered the folder, may name the folder. The bare IDs of removed orders may also stand in entries of the journal that belong to no project, in the cause of a hold on the login, and in the service's log. The first two may not be changed, and an ID says nothing without its order. The log is cut by size as it always is (10 MiB, four older copies) and is not searched: an internal error in it may quote more than an ID.

**The project's keys stay hidden.** What no walled process is shown is worked out from the registered projects, and the folder `.vigivela/secrets` stays where it is. Where it is not empty, the warning says so, and its path is kept in a list of its own, so that an agent that works in a folder around it is not shown it. Registering the project again takes it off the list.

A test fills a project with every kind of row and file, removes it, and looks for its words, its path and its IDs in the database, its write-ahead log and the state directory; only bare IDs in the places named in step 4 may be left. It gets its list of tables from the database itself, so that a table added later and forgotten here makes it fail.

### 9. Look and motion

Light by default, as the reference is, with a dark theme behind a switch. The ground is pale grey, the main part a white sheet with round corners. Blue moves, orange is "you", green and red are results and always come with an icon and a word. From the reference come the frame, the panels with a tinted head and the panel at the side, and on an order's page the dotted canvas, its cards, the rounded lines and the floating bar; its name, logo, icons and drawings do not.

Glass is on controls that float or move (tabs, filter, the bar on the canvas, dialogs, the slider), as the library's own rules say.

Motion shows something. In the list of projects a light runs along an order's line of steps to the step at work, bars grow, and the strip that waits catches the eye. On the canvas cards come in along the flow and the lines draw themselves; dots run on the lines where work is under way; a light goes round the card at work; on the line into a card that waits they are orange and slower, and the card pulses; an order that moves on hands the light to its next card; the checks tick off one by one; the canvas glides when it changes; figures count to their value. With reduced motion set, all of it stands still and nothing is lost.

The page stays open for hours, so motion has a budget: only position, scale and opacity move, on small areas; nothing moves where nothing is at work or waits, nor in a tab that is not seen. What moves without a pause costs most, however small it is: an arrow that swayed all the time took as much as the rest of its page (`trials/results.md`, 9). So a movement rests between two beats. What moves is an element of its own: dashes that crawled along a line had the whole picture drawn anew, and took twice as much as everything else on the order's page (`trials/results.md`, 12).

No text is ever cut off by its own box. In a low window the panel at the side scrolls; its parts keep their height. In the sketch the orange head was squeezed there and lost its last lines (the user, 2026-12-29), because a box that hides what overflows may shrink to nothing in a flex column. So each page is looked at in a low window too (1360 x 640, 1440 x 560), not only in a narrow one, with every kind of waiting.

From 360 px up. On a narrow screen the side bar becomes a drawer, an order's line of steps names only the step it is at, the canvas becomes a column of cards from top to bottom, and the panel with the next step comes first.

The canvas is about a hundred lines of our own. A graph library is not needed: the places of the cards are known, and nothing is edited.

English and Traditional Chinese, by the browser's language, with a switch. The words of an order stay as they were written, except that its title and the AI's questions with their answers are shown in the owner's language where the agent gave them (section 4).

## Dependencies

`react`, `react-dom` and `@ui-sdk/core` and `@ui-sdk/react` (Apache-2.0, pinned: a beta), `tailwindcss` for the build; the Liquid Glass files (MIT) are copied in unchanged with their notice, and what we need different goes through their props. The library is two months old, has one maintainer and calls itself a beta. So it is used behind a thin layer of our own names: if it has to go, the controls lose their glass and nothing else changes. Geist (OFL) is embedded; Chinese uses the system's font, as a Chinese one weighs several MB.

## Order of work

One branch and one release; each slice is usable by itself.

1. The server: the port, the ticket and the key, its own list of requests, the setting, `vigivela dashboard`, `doctor`. The frame in both languages, light and dark, the list of projects with names, counts and state, and "This machine", all read only.
2. The glass controls and Tailwind, which nothing needs before. Projects by ID. An order's canvas, its steps; a project's orders with labels and filter; `changes.since`.
3. Who may write (`page` as an interface, "only reads without a wall"), with the first thing it writes. What waits for a person: every cause, the orange strips, `choices`, and the language setting with titles and questions.
4. Usage by model, cost, charts, and the bars and figures on the list and on a project's page.
5. Adding a project, with the chooser; `init` proposes `gh` or `glab` by the same rule.
6. Removing one, in the CLI and on the page.
7. Motion, phone, the Mac; `docs/`, README, the skill.

Tests: rules and figures as unit tests; the server's refusals and the removal against a real service and database; in a real browser one walk only: answer a waiting order and see it go on. No test uses the network. The walk needs a browser on the machine and drives it over its own debugging port, as the sketch was looked at, so no package is added; where there is no browser it is skipped and says so.

## Ours, not asked for

The user has seen most of these in the sketch and did not object; none was agreed to by name. The slider and the typed name before a removal, `choices` with a question, the second language, the dark theme, the search, and turning the page off.

## Not in this version

- A page for all machines at once: each service shows its own projects.
- Reaching it over the network without SSH.
- Placing or editing an order: orders come from a conversation (0.4.0).
- How far the agent is within a step (step E3).
- Lessons and rules (decision 15 of `tasks/2026-12-23-direction/todo.md`): there are none yet.
- Starting with the machine: 0.9.0. After a reboot the page is there from the first `vigivela` command on.

## Not known yet

- Whether the program with the page builds and runs on the Mac: only Linux was tried.
- Whether a browser installed as a snap or a flatpak may read the file that leads it to the page. The printed address is the way out.
- How the glass behaves on a weak graphics card. The library falls back to plain CSS (read).
- How the list of projects reads with many open orders. The sketch shows two in one project; from the sixth on, a project's card names the rest as a number that leads to its page. Several strips at once are not drawn either.

## Found while building slice 1

- **The wall keeps the port away.** The drills of both walls hold a listener on `127.0.0.1` of the machine and a process behind the wall that does not reach it (`drill-walls.test.ts`, `drill-sandbox-runtime.test.ts`), on Linux and on the Mac. The page's port is one like it.
- **Bun 1.3.14 goes on answering open connections** after `server.stop()` followed by `server.stop(true)`; `stop(true)` at once ends them, there and in 1.4.5. The unit test caught it.
- `machine.show` carries where the page is, so there is no request for it alone.
- The services of the tests and of the live scripts serve no page (`VIGIVELA_DASHBOARD=off`), or they would take the owner's port.
- The `ssh -L` line names a port 10,000 higher on the other machine, which has a Vigivela of its own on 8485.
- **A fresh agent checked the slice and refused it** (2026-12-29). Seven faults, all worked in: a request that is never sent to its end held a change of the port and the stop of the service, and needed no key for that; two changes of the port at once left the wrong one open, one of them after the stop; a `VIGIVELA_DASHBOARD` that is no port broke the start halfway; a new ticket pasted into an open tab did nothing; an agent that could not be used was called installed in Chinese; the specification promised a command for every finding; `config dashboard` named no way out of a taken port. The first three have unit tests that fail on the code of before.
