# Media

A hub page plugin: a **Media** button in the chat header opens a right panel with every picture, video, HTML and MD file
of this chat, for its whole history.

- One feed by day, newest first; a filter by type with counts (All, Pictures, Video, HTML, MD).
- Pictures and videos open in a viewer over the chat (arrows, Esc, swipe on a phone); the viewer steps through the
  filtered type only.
- HTML and MD open in Files in a new tab; a blocked tab gets a notice with an Open link.
- Sources: files the session sent, the owner's attachments, absolute paths named in the text (shown only where the hub
  itself would open them, the same check as the chat's own links).
- A file gone from disk says so on its tile and in the viewer; a video the browser cannot play says so and offers Files.
- A new file while the panel is open comes on top with a New mark; no connection keeps what loaded and catches up.
- On a phone (≤760 px) the panel covers the chat and the viewer goes full screen.

Needs hub page API 1.37+ (`session.aside`, `session.header`, `css` in the manifest). No `run`, no skills, no settings.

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
(every kind of file, a .mov, a broken mp4, files gone from disk, paths in text), `empty` and `many` (400 pictures).
Its `/__stand` page switches a 500 on history, offline (the hub drops the connection), a slow answer and adds a new file.

`npm run e2e` serves the installed core's page (`HUB_CODE`, default: the hub's package folder) from a small Node server
with synthetic chats (every file type, an empty chat, 400 pictures over three history pages), on its own headless
Chromium. It needs `ffmpeg` (`FFMPEG=…`) to make the test media; screenshots go to `tests/out/shots` (`SHOTS=…`). Pass
words of a step name to run only those steps. Nothing touches a live hub.

Layout: `web/model.js` turns history rows into one list (no DOM; unit-tested), `web/main.js` draws the panel and the
viewer, `web/media.css` its look (classes start with `mp-`), `web/icons.js` the icons.
