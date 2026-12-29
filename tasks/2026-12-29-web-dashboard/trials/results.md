# What was tried (2026-12-29)

On Linux with Bun 1.4.5, the page's packages at the versions the design names. Not on the Mac, and not with Bun 1.3.14.

| # | Tried | Seen |
|---|---|---|
| 1 | A React page with Liquid Glass inside one compiled executable | Works. 109.9 MB against 109.2 MB for an empty program. With a single button the script is 637 KB (205 KB compressed) and the stylesheet 78 KB; the whole sketch is 649 KB and 88 KB |
| 2 | Bun's own import of an HTML file, with `--compile --bytecode` and a `fetch` function beside it | The page answers 200, its script and stylesheet 404. So the page is built first and its files are embedded with `with { type: 'file' }` (`server.ts`), which the key check needs anyway |
| 3 | A key, given once in the address and then kept in a cookie | Without it 401, with it 200. The design does **not** take the cookie: browsers send one to every port of a host |
| 4 | A foreign `Host`, a foreign `Origin` | 421 and 403 |
| 5 | A strict content policy (`default-src 'none'`, the page's own files only, inline styles allowed) | The browser reported no violation, and a picture shows the glass drawn |
| 6 | The sketch in a browser at 1280, 390 and 360 px, by software rendering | No page wider than the screen, once `html` clips: a glass button draws 11 px beyond its own edge. The filter, the answer and both dialogs work |

Not tried: the key kept in the browser's storage and sent as a header, which the design takes; the port seen from behind the wall, on either system.

`sketch/` is the source of the sketch, with invented names and texts. The figures and times are those of a real project. It needs the files of Liquid Glass in `components/`, which are not copied here.

Read, not tried: one other local tool with a page of its own, codebase-memory-mcp, does much the same. Its shared service serves the page on a fixed port that a flag changes and that is remembered, a project stands in the address, and it checks `Host` and `Origin`. It asks for no key.
