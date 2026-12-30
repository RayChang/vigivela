# Wording proposed for the specification (5.4)

Status: **agreed by the user and written into `docs/vigivela-implementation-spec.md` on 2026-12-30**, with the sentences there that said otherwise put right, and more exact than below on when the files from before the order are asked. The specification is what counts from here on. The first change is the one that matters: until now every command of a project ran behind the wall.

## 1. Walls: the first sentence

Now: "The service starts every process of an executor's call, and every check command, behind a wall."

Proposed: "The service starts every process of an executor's call, and every check command, behind a wall, but for a check that the owner accepted to run outside it (see End-to-end tests)."

## 2. New paragraph after "Finding the checks"

**End-to-end tests.** Looking for the checks also finds the project's end-to-end tests: by what its CI runs, by its scripts, and by the settings files of the usual tools. They are tried behind the wall as any command. For those that do not pass there, a question of its own names each command and says what a yes means: that it runs outside the wall with the owner's rights, files, logins and network, by itself, on every order whose files it covers, with code in it that an agent wrote and nobody has read. The answer proposed is no. After a yes each is run once outside, and one that passes becomes a check with `outside: true`. Left out, each with its reason, are commands that look at a deployed site, only set something up, are made for a person at the screen, or need a phone.

A check outside the wall is run by the service alone, at the review, once every other check has passed; no agent can start it. It runs in a copy of the order's files, with the environment of the owner's login shell and `CI=1`, one at a time on a machine, and ends with everything it started. The known secrets are taken out of what is kept of its output. Where it fails twice, the service finds out whether the work is to blame: it runs the command once on the files from before the order, if it passed when it was tried, or looks for what the output says is missing. A command that fails there too, or lacks something of the machine, leaves the criterion unverified, and the owner is asked; otherwise the work goes back. Where the order changed the script, the settings or a file that the command names, it is not run: the order waits (`check_changed`) until the owner has looked at that change, and their `retry` counts for that change only.

## 3. New paragraph after "The evaluator's judgment at `accept`"

**The page in a browser.** Where the evaluator may run commands, the project has a page (its start command is asked at `init`) and no end-to-end test among its accepted checks, the default wall is in force and a browser is found, the evaluator can open the page of the result: click, fill in, read what shows, take a picture, and see errors and requests. It is told so at the negotiation, so that a procedure may be steps on the page. At its first step the service starts the page's command, the browser and chrome-devtools-mcp, which is part of Vigivela, together behind the wall of a project's command, in a copy of the result that is removed afterwards. The page is started once for a judgment, and has the project's files and no network. No script of the evaluator's runs in the page, and nothing is sent to the makers of the browser or of chrome-devtools-mcp. All steps of a call, at most 150, are one recorded run, which a `pass` cites as any other; the record keeps each step and the errors of the page. A page that does not start is told with its last lines, and no pass can rest on it. The browser is the one without a window that Playwright or Puppeteer installed, on Linux also an installed Chrome or Chromium, or the one named in `VIGIVELA_BROWSER`; `vigivela doctor` says when one is missing.

## 4. In "The roles at the executor boundary"

After "A role conversation ends as a failed call after 12 model requests": ", 100 where the evaluator has the page in a browser".
