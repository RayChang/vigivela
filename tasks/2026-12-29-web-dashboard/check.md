# Check of the design by a fresh agent, 2026-12-29

A read-only agent that had no part in the design compared it with the user's words and the code at `6b52726`. It named twelve corrections. Each was looked up in the code by the main session before the design was changed, except where the last column says otherwise. No build, no test and no running service was part of this.

| # | What was wrong in the design | What the design says now | Looked up |
|---|---|---|---|
| 1 | The key outlived the service and lay in the browser's storage for a fixed port: whoever took the port later could read it | The key lives in memory, as long as the service holds the port; a ticket that works once brings it to the browser | `control.ts`; how a browser keeps storage by address is known, not tried here |
| 2 | Not every process the service starts is behind the wall: the owner's notify program is not | It cannot get a ticket over the socket. The rest is named as a loss | `notices.ts:130`, `control.ts:14-16` |
| 3 | "Cancelled in the usual way" refuses an order of a series, and closes requests that the warning said would stay | An ending of its own that does neither | `decisions.ts:470`, `:569-575` |
| 4 | Rows without a project's or an order's ID, and work that goes on writing | Each named; the project is marked first and nothing starts for it | `migrations.ts`, `calls.ts:255-270`, `database.ts:45`. Two proposals of the agent were not taken: changing entries of the journal and of `login_holds`, as both refuse any change |
| 5 | Files that git ignores lie only in the state directory; the retry had no list to go by | The warning counts them; the mark holds the list | `ordertree.ts:264-275` |
| 6 | Seven kinds of waiting, the code has more | The service's own rule decides; every cause has a sentence, and a test holds it to that | `words.ts:25-30`, `notices.ts:66-99` |
| 7 | Adding left out what `init` offers: making the repository, the page's command, the main line, which service | Added | `where.ts:95-137` |
| 8 | A project whose folder is gone could be neither opened nor removed | Named by its ID | `handlers.ts:397`, `resolve.ts:6-12` |
| 9 | Every request of the service could be reached through the port | The port has its own list | `protocol.ts:25-57` |
| 10 | Slices leaned on things no slice built | The order of work is written anew | |
| 11 | Titles exist already, questions follow the request's language, and no setting for the owner's language exists | Said so; a setting is added | `brief.ts:397-404` |
| 12 | A removed project's secrets would no longer be hidden from an agent that works around its folder | Its path is kept in a list of its own | `engine.ts:1012-1021` |

Confirmed by both: 15 guarded kinds of row belong to a project or an order (18 guards in all; `login_exchanges`, `login_holds` and `machine_settings` are the machine's).
