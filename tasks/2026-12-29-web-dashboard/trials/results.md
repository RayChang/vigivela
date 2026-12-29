# What was tried (2026-12-29)

On Linux with Bun 1.4.5, the page's packages at the versions the design names. Not on the Mac, and not with Bun 1.3.14.

| # | Tried | Seen |
|---|---|---|
| 1 | A React page with Liquid Glass inside one compiled executable | Works. 109.9 MB against 109.2 MB for an empty program. With a single button the script is 637 KB (205 KB compressed) and the stylesheet 78 KB; the whole sketch is 649 KB and 88 KB |
| 2 | Bun's own import of an HTML file, with `--compile --bytecode` and a `fetch` function beside it | The page answers 200, its script and stylesheet 404. So the page is built first and its files are embedded with `with { type: 'file' }` (`server.ts`), which the key check needs anyway |
| 3 | A key, given once in the address and then kept in a cookie | Without it 401, with it 200. The design does **not** take the cookie: browsers send one to every port of a host |
| 4 | A foreign `Host`, a foreign `Origin` | 421 and 403 |
| 5 | A strict content policy (`default-src 'none'`, the page's own files only, inline styles allowed) | The browser reported no violation, and a picture shows the glass drawn |
| 6 | The first sketch in a browser at 1280, 390 and 360 px, by software rendering | No page wider than the screen, once `html` clips: a glass button draws 11 px beyond its own edge. The filter, the answer and both dialogs work |
| 7 | The second sketch, after the user's reference, in a browser at 1440, 1180, 390 and 360 px, light and dark | No page wider than the screen (measured at 390 and 360). All seven kinds of waiting, the answer with what follows it, adding, the warning before a removal, filter by search and the theme switch work |
| 8 | What the motion costs, as CPU time of the browser drawing by software, on a machine that was busy with other work (load 4 to 7, so rough figures) | The page of all projects took 242 %, 94 % without the light that turned behind a card and 138 % without the pulse; the order's page 249 %, 33 % with all motion off. After the light became a small spot on the card's edge, the pulse rests between beats, and shadows and dashes no longer repaint the whole page 60 times a second: 183 to 223 % and 172 %. Still much without a graphics card |
| 9 | The third sketch, the canvas on an order's page only, at 1440, 1180, 390 and 360 px, light and dark; all three registered projects, one with a single old order, one with none | No page wider than the screen (measured at 1440, 390 and 360). Adding, removing a project without orders, the warning for one with orders, and both tabs work. The motion of the list of projects took 164 and 191 % (load 2), 106 % without the arrow that swayed all the time and 110 % without the light on the steps. With both resting or in steps: 51 and 78 %, where an empty page measures 65 %, so nothing is left to see |
| 10 | The browser's own folder field (`<input type="file" webkitdirectory>`) in Chromium, given a folder with two files | The page learns `demo-folder/a.txt` and `demo-folder/src/b.txt`, a made-up `C:\fakepath\a.txt`, no path of the folder, and it is handed every file |
| 11 | Our own chooser in the sketch, at 1440 and 390 px | Marking, opening, going up, back to the home folder and choosing work; a registered folder is refused; a folder without Git leaves only "written into the folder" |
| 12 | The motion of an order's page at work, as built, with a processor drawing it (load under 1) | With dashes that crawled along the line into the card at work 200 %, without them 27 %, with nothing moving 4 %. With dots of their own on that line and a light round the card, both resting between two rounds: 89 %, with nothing moving 9 % |
| 13 | The same on a Mac with a graphics unit of its own (M1 Max, Chrome without a window, 1440 x 900 at double density), as shares of one of its ten cores | An order's page at work 25 %, one that waits 22 %, the list of projects 13 %, a project's page 12 to 19 %, nothing moving 0 %; 60 pictures a second everywhere. The dots alone, the light alone and the small spinner alone take 13 to 17 % each: what costs is that something moves at all, not what |
| 14 | The page in Safari's engine on the same Mac (a `WKWebView` that is not shown on the screen): an order at work, one that waits at 390 px, the list, a project | All drawn as in Chrome, with the glass; the light follows the card's edge and the dots their line. A page that nobody sees asks for nothing and says that it is reading until it is looked at |

Not tried: the key kept in the browser's storage and sent as a header, which the design takes; the port seen from behind the wall, on either system.

`sketch/` is the source of the third sketch, with invented names and texts. The figures and times are those of a real project. It needs the files of Liquid Glass in `components/`, which are not copied here.

Read, not tried: one other local tool with a page of its own, codebase-memory-mcp, does much the same. Its shared service serves the page on a fixed port that a flag changes and that is remembered, a project stands in the address, and it checks `Host` and `Origin`. It asks for no key.
