---
title: The page in the browser lessons
summary: Pitfalls found while the service learned to serve a page and the page learned to add projects, each with its signal and a tripwire.
category: lessons
tags: [lessons, interface, service, build]
status: seedling
sources: [tasks/2026-12-29-web-dashboard/design.md, tasks/2026-12-29-web-dashboard/todo.md, tasks/2026-12-29-web-dashboard/trials/results.md, tasks/2026-12-29-add-project-page/todo.md]
created: 2026-12-30
updated: 2026-12-30
---

# The page in the browser lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The sources are the task files named in the frontmatter.

## A request that never ends held the service

- **Failure mode.** Whoever began a request and never sent its end held a change of the port and the stop of the service. It needed no key for that, as the key is asked for once the request is there.
- **Signal.** A fresh verifier of the first slice.
- **Tripwire.** `close` (`src/service/dashboard.ts`) waits for a limited time and then ends every connection; `test/unit/dashboard.test.ts`, "whoever sends a request without ever ending it holds neither a change of the port nor the stop".

## Two changes of the port at once

- **Failure mode.** The one that ended last won, whichever was asked for last, and one of them opened a port after the service had stopped.
- **Signal.** The same verifier.
- **Tripwire.** The changes take turns; the same file, "of two changes at once the last one holds, and none opens a port after the stop".

## Stopping gently first kept old connections alive

- **Failure mode.** On Bun 1.3.14 `server.stop()` followed by `server.stop(true)` goes on answering the connections that are open. `stop(true)` at once ends them, there and in 1.4.5.
- **Signal.** The unit test of the port change.
- **Tripwire.** The order stands in `close` with its reason. A change there is tried with both versions of Bun.

## A page inside the compiled program answered without its script

- **Failure mode.** Bun does not put an HTML import into a program compiled with `--bytecode`: the page answers 200, its script and stylesheet 404.
- **Signal.** A trial before the design was settled.
- **Tripwire.** `scripts/build.ts` builds the page first and embeds its files.

## What moves without a pause costs most

- **Failure mode.** Dashes that crawled along a line redrew the whole canvas: 200 % of a core, against 27 % without them, where the processor draws. Glass drawn by the processor took two and a half cores, on a page that stands open all day.
- **Signal.** The browser's CPU time, measured with everything on and with one thing off at a time.
- **Tripwire.** Only position, scale and opacity move, with a rest between two rounds, and `src/web/glass.tsx` turns the glass off where there is no graphics card. No test measures it: a new motion is measured by hand.

## The service saved nothing once the page was closed

- **Failure mode.** Trying a project's checks takes minutes. What passed was saved by the page, so nothing was saved when the owner closed it.
- **Signal.** A fresh verifier.
- **Tripwire.** For the page the service saves by itself (`save`, `src/engine/trying.ts`). Work that outlasts a click belongs to the service.

## A login that could not be read was called "not logged in"

- **Failure mode.** On a Mac a service that was started over SSH finds the keychain shut. `gh` then says that the token "is invalid", and the page asked the owner to log in, which they had done.
- **Signal.** The owner, adding a project by hand after an update that had been started over SSH.
- **Tripwire.** `loginOf` (`src/engine/programs.ts`) tells this case apart and says how to start the service again. An order that makes its request with `gh` still stops with what `gh` says. On a Mac the service is started from a terminal of the machine itself.

## A test took the owner's port

- **Failure mode.** A service started by a test or a live script serves the page too, on the port of the owner's own service.
- **Signal.** Found while the first slice was built.
- **Tripwire.** `VIGIVELA_DASHBOARD=off` in `makeSandbox` (`test/helpers/harness.ts`) and in the live scripts. A new script that starts a service sets it too.

## See Also

- [[decisions/dashboard]]
- [[lessons/test-machines]]
- [[decisions/runtime-and-service]]
