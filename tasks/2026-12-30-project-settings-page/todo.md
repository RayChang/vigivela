# A page for a project's settings

Asked for by the user on 2026-12-30: "目前 Dashboard 裡新增完專案後如果想修改設定會無處可去，所以想新增一個專案設定的頁面". Branch `feature/project-settings-page`, from `develop` at `f43cae6` (0.8.2 and a refresh of `kb/`).

The page that adds a project says "All of it can be changed later", and there is no place on the page to do it: each setting needs a command of its own (`vigivela init`, `config executor`, `config delivery`, `policy accept`, `checks find`).

## Design

- **Where.** `/p/<project>/settings`, opened by a button in the head of the project's page. Not a third tab: a project without orders shows no tabs, and that is just what a project is right after it was added.
- **What.** The questions of the page that adds a project, in the same rows, filled with **what is in force** and not with what `init` would propose. Beside them what `config executor` sets: the model, the attempts of an order and the time one call may take.
- **One button.** The panel at the side lists each change as "from → to" and saves them in one go. Nothing is sent that was not changed, so a setting changed meanwhile by a command is not put back.
- **What a change does to open orders** is said beside it, as it differs: a way of delivery holds from the next order on; the rules hold at once; an order agreed on for one AI waits for its owner when another is chosen.
- **What stays in a terminal**, as the specification says of the page: where a key or token is kept, and logins. Also accepting a rules file or a checks file that was edited by hand: the page says that it is so and gives the command.

### What the service gains

- `project.settings`, for the page only and reading only: what `adding.look` says of the folder, with the choice of the AI, the way of delivery, the rules and the checks in force.
- `keepSources` of `project.init`: the documents accepted stay as they are. Without it, a changed page command would also accept every document found since, or note it as left out for good.

## Checklist

- [x] `keepSources`, with a test that a changed page command leaves the accepted documents alone
- [x] `project.settings`
- [x] The plan of the page (`src/web/settings/plan.ts`) with unit tests: as it is, nothing is a change; each change sends its own part only
- [x] The page, both languages; the button in the head of the project's page; the words of the page that adds one
- [x] The walk in the browser goes through the settings (`test/integration/dashboard.test.ts`)
- [x] Looked at in a real browser: both languages, light and dark, a phone's width, a low window; a project with a remote, one straight into the folder, one with its own rules file, one whose folder is gone, a service without a wall
- [x] A fresh `dispatch-verifier`: two rounds with findings, all fixed, the third PASS (see Verifier below)
- [x] `bun run typecheck`, `bun run build`, `bun run test` on Linux
- [x] The same on the Mac before the merge
- [x] README
- [x] The sentence for the specification, on the user's word of 2026-12-30
- [x] The release as 0.8.3, on the same word ("這個變更可以先更新上去嗎？"): develop, main, tag, both machines

## Acceptance

1. A project just added, without an order, has a way to its settings on its page.
2. Opened and not touched, the page lists no change and the button is off, whatever the project's settings are.
3. After a change of one setting, `vigivela config --json`, `vigivela policy --json` or `vigivela init --preview --json` shows it changed and the rest as before.
4. The journal names each change as made through the page.
5. Without a wall the page shows the settings and changes nothing.

## Draft for `docs/vigivela-implementation-spec.md`

In the paragraph "The page.", in the place of "It adds a project, with what `init` asks, and removes one.":

> It adds a project, with what `init` asks, changes later what was answered there and the model and limits of `config executor`, and removes one.

## Working notes

- **Dispatch.** A single chain (the read, the plan, the page, the test), so the main session builds it, and a fresh verifier checks it.
- **Decision: up to three requests, in the order `project.init`, `config.executor`, `policy.accept`, and it stops at the first refusal.** Which rules can be accepted follows from where results go. What was not sent stays on the page as unsaved.
- **Decision: a document found since is off until the owner turns it on.** `init` would take it. Once documents are saved, those left off count as left out, as with `init --exclude`.
- **Decision: the limit of tokens is shown where one is set, and changed in a terminal.** The token ceiling was set aside on 2026-12-19.
- **Decision: the model API can be kept and its limits changed, and not chosen anew.** The service takes from the page no place of a key but the one in force.
- **What a change does to open orders** (checked in the specification and the code): results: "orders under way keep what they began with"; the AI: `executor_not_authorized`; attempts: "a change keeps the limits of the agreement in force"; documents: read for each call (`contextFor` in `src/engine/engine.ts`).

- **Decision: the limits stay when another AI is chosen; its model is its own.** They were reset to the usual ones unseen before the verifier's first round.

## Verifier

First round (2026-12-30): every command passed, and reading found nine faults. Five got a test that was red first (`test/unit/web-settings.test.ts`), the others are words.

1. A payer agreed to was sent as another one when it changed in between. It counts only while it is the one that was shown.
2. Another AI reset attempts, minutes and the token limit without saying so. They stay now, and whatever is sent and differs is listed.
3. (and 9.) A remote that leads elsewhere under the same name was taken for the one chosen, so its token was shown and then dropped. It is named now and has to be chosen anew; a token that goes is said.
4. Another program is used by open orders at that remote too: said so now.
5. A choice taken back stayed a choice. `settled` drops it.
6. A checks file that was deleted: said now that what was accepted still runs.
7. Accepted documents that cannot be read went at the next save of documents, unseen. They are listed.
8. "Orders that waited for an AI go on" left out those agreed to for another AI.

Second round (2026-12-30): FAIL again, with eight of the nine fixed. Fixed since, the first three with a test that was red first:

- Open orders to a remote that results leave are sent with plain Git, without the program or the token (`withNow` in `src/engine/requests.ts`): said now.
- The token limit that comes with a project's first AI was sent and not listed. It is a line of its own now. Choosing no AI says that the model and the limits are not kept.
- The same host and path at another port or scheme is another address to the service: `web` joined what `init --preview --json` offers of a remote (additive), and the page compares it.
- A refusal was not shown where the read after it failed as well: it is said there, with "only a part was saved". Acted out in a browser.
- A main line that a command set meanwhile is no choice any more.
- A read that was overtaken by a newer one does not clear the page.

Left as it is: a payer agreed to is dropped where the AI is not ready for a moment, and the owner agrees again.

Also: a read that fails after a save no longer leaves the old values in sight as if they were in force. Left as it is: `project.init` with `keepSources` and `makeRepository` in a folder that is no project makes the repository before it refuses; the page never sends that.

## Follow-ups, not done here

- `src/service/handlers.ts` (`handleConfigExecutor`): the page that adds a project offers the model API where it is the machine's default, and the service refuses the place of its key, since the new project has none in force. By reading the code, not tried. The page then shows the command to type.
- `src/web/parts.tsx` (`placeOf`): a remote that is a directory of this machine has no name, so its choice reads "A branch at " and nothing. Seen in the trial; the page that adds a project has it too.

- `src/web/settings/settings.tsx`: three moments the last verifier's round named, all rare, none seen in a run, none saves anything wrong. A check trying that ends during a save, and whose read then fails, leaves the old values beside "Saved"; where a command sets the very main line that was picked and the next read fails, the button says "Reading" until the page comes to the front again; a payer agreed to is dropped where the AI is not ready for a moment.

## Results

2026-12-30, on Linux, on top of `f43cae6`, Bun 1.4.5.

- `bun run typecheck` → exit 0. `bun run build` → ok.
- `bun run test` → exit 0: 1830 pass, 25 skip, 0 fail; the skipped ones are in files this task did not touch. Time budget ok: 329.91 s of 350.7 s; `drill-series.test.ts` was over its own ceiling in the run and within it alone.
- Checkpointer conformance → the same results as MemorySaver.
- By hand in a real browser, on made-up projects: saving documents, the page's command, attempts, minutes and "on its own" and comparing with `config`, `policy` and `init --preview`; a refused document; undo; the main line of a project with a remote; results taken out of the folder; a file of its own rules; checks found and tried; a deleted checks file; a remote that moved; the second request refused and the read after it failing; a gone folder; no wall; a phone's width.

On the Mac, the whole of 0.8.3 (`3ecba95`), Bun 1.4.5:

- `bun run typecheck` → exit 0. `caffeinate -is bun run test` → exit 0: 1805 pass, 50 skip, 0 fail, 127.32 s of 156.3 s. Two files were over their own ceilings in the run and within them alone.

Not tried: a change of settings while a real order is at work. What the page says of open orders comes from the specification and the code.
