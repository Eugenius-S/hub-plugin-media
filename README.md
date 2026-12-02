# Media

A hub page plugin: a **Media** button in the chat header opens a right panel with the pictures, videos, HTML and MD
files of this chat, newest first.

- On opening the panel reads one part of the history: the newest files. Older ones come only on **Find older**, which
  shows what it has read so far and has a **Stop**; nothing reads the whole history by itself.
- Where the hub has the files API (`GET /api/history/files`, it answers with `files: true`), a part is 100 rows that
  hold files. On an older hub (404) a part is 500 rows of `/api/history`, and Find older counts the messages it read.
- One feed by day; a filter by type with counts (All, Pictures, Video, HTML, MD), with a "+" while older ones remain.
- Pictures and videos open in a viewer over the chat (arrows, Esc, swipe and Back on a phone), including those named
  in the text; the viewer steps through the filtered type only. **Open in a new window** sits by the close button.
- HTML and MD open in Files in a new tab; a blocked tab gets a notice with an Open link.
- Sources: files the session sent, the owner's attachments, absolute paths named in the text (shown only where the hub
  itself would open them, the same check as the chat's own links).
- Files gone from disk and the agents' `AGENTS.md`, `CLAUDE.md` are not shown or counted. A video the browser cannot
  play says so and offers Files.
- A new file while the panel is open comes on top with a New mark; no connection keeps what loaded and catches up.
- On a phone (≤760 px) the panel covers the chat and the viewer goes full screen.

Needs hub page API 1.37+ (`session.aside`, `session.header`, `css` in the manifest); with 1.44+ (`asidePanel`) the
panel follows the core's own open and close. It leaves the core's markup alone (no `.side-toggle`, no reading of the
page layout). No `run`, no skills, no settings.

## Install

Plugins → paste the repository link. Nothing to configure.

## Develop

```
npm install          # Playwright for the end-to-end run
npm test             # the data model: node --test
npm run e2e          # the real page of the core on a stand with synthetic chats
npm run stand        # the same stand held open for a hand check, until Ctrl+C
```

`npm run stand` (`PORT=…` for a fixed port) prints `http://127.0.0.1:<port>/#/s/demo` and keeps serving: chats `demo`
(every kind of file, a .mov, a broken mp4, files gone from disk, paths in text), `empty`, `many` (400 pictures) and
`huge` (50,000 rows). Its `/__stand` page switches a 500 on history, offline (the hub drops the connection), a slow
answer and adds a new file.

`npm run e2e` serves the installed core's page (`HUB_CODE`, default: the hub's package folder) from a small Node server
with synthetic chats, on its own headless Chromium. The stand answers `/api/history/files` the way the core does; steps
check both it and a 404 from an older hub. It needs `ffmpeg` (`FFMPEG=…`) to make the test media; screenshots and the
measure (`measure-<version>.json`: requests and bytes of history read on opening the long chat) go to `tests/out/shots`
(`SHOTS=…`). Pass words of a step name to run only those steps; `PLUGIN=<folder>` runs another copy of the plugin on the
same stand. Nothing touches a live hub.

Layout: `web/model.js` turns history rows into one list (no DOM; unit-tested), `web/main.js` draws the panel and the
viewer, `web/media.css` its look (classes start with `mp-`), `web/icons.js` the icons.
