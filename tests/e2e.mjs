// End-to-end check of the Media panel on the core's real page, in a headless Chromium, against a stand-in server.
// The stand-in serves the core's own page and scripts (HUB_CODE, the installed hub's code folder by default) with a
// made-up snapshot and chats, so nothing touches a live hub. `npm run e2e`; FFMPEG=<path> if ffmpeg is not on PATH;
// SHOTS=<folder> for the screenshots (tests/out/shots by default).
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CODE = process.env.HUB_CODE || (process.platform === "win32"
  ? path.join(process.env.LOCALAPPDATA || "", "hub-core", "code") : path.join(os.homedir(), ".hub-core", "code"));
const STATIC = path.join(CODE, "modules", "web", "static");
const VENDOR = path.join(CODE, "modules", "web", "vendor");
const OUT = path.join(ROOT, "tests", "out");
const FX = path.join(OUT, "fx");
const SHOTS = process.env.SHOTS || path.join(OUT, "shots");
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const SERVE = process.argv.includes("--serve");   // a stand for hand checks: the same server, no browser, held until stopped
const ONLY = process.argv.slice(2).filter((a) => a !== "--serve");
if (!fs.existsSync(path.join(STATIC, "index.html"))) { console.error(`no hub page in ${STATIC} (set HUB_CODE)`); process.exit(2); }
fs.mkdirSync(FX, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

/* ---------- files of every kind ---------- */
function fixtures() {
  const ff = (out, ...args) => {
    const p = path.join(FX, out);
    if (!fs.existsSync(p)) execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...args, p]);
    return p;
  };
  const fx = {
    wide: ff("wide.png", "-f", "lavfi", "-i", "testsrc2=s=1280x720", "-frames:v", "1"),
    tall: ff("tall.png", "-f", "lavfi", "-i", "smptebars=s=720x1280", "-frames:v", "1"),
    square: ff("square.jpg", "-f", "lavfi", "-i", "mandelbrot=s=900x900", "-frames:v", "1"),
    webm: ff("clip.webm", "-f", "lavfi", "-i", "testsrc2=s=640x360:d=3:r=25", "-c:v", "libvpx-vp9", "-b:v", "300k"),
    mov: ff("prores.mov", "-f", "lavfi", "-i", "testsrc2=s=640x360:d=2:r=25", "-c:v", "prores_ks"),
    broken: path.join(FX, "broken.mp4"),
    md: path.join(FX, "notes.md"),
    html: path.join(FX, "index.html"),
  };
  fs.writeFileSync(fx.broken, "this is not a video, only bytes that look like one by the name");
  fs.writeFileSync(fx.md, "Draft\n\n# Как устроена панель «Медиа»\n\nТекст заметки.\n");
  fs.writeFileSync(fx.html, "<!doctype html><title>Landing</title><h1>Landing</h1>");
  return fx;
}

/* ---------- made-up chats ---------- */
const DAY = 86400, NOW = Date.now() / 1000;
const today = (h, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); return Math.min(d.getTime() / 1000, NOW - 60); };
const WIN = "C:\\work\\demo";
const ATT = (seq, name) => `C:\\hub\\attachments\\a${seq}\\${name}`;
const disk = new Map();     // a path the server knows -> a real file (null: gone from disk)
const verdict = new Map();  // a path in text -> what /api/paths answers for it
const keyOf = (p) => String(p).replace(/\\/g, "/").toLowerCase();

function chats(fx) {
  const S = { demo: [], empty: [], many: [] };
  let seq = 1000;
  const push = (name, row) => { const list = S[name]; seq += 1; list.push({ seq, k: list.length, rev: list.length + 1, ...row }); return seq; };
  const sent = (name, ts, source, real, extra = {}) => {
    const file = source.split(/[\\/]/).pop();
    const at = push(name, { ts, kind: "file", name: file, caption: null, source, image: /\.(png|jpe?g)$/i.test(file), video: /\.(webm|mp4|mov)$/i.test(file), ...extra });
    const row = S[name][S[name].length - 1];
    row.path = ATT(at, file);
    disk.set(keyOf(row.path), real);
    disk.set(keyOf(source), real);
    return row;
  };
  const say = (name, ts, text, kind = "out") => push(name, kind === "in"
    ? { ts, kind, id: `m${seq + 1}`, text, attachments: [], channel: "web", from: { kind: "owner" } }
    : { ts, kind, text });

  // demo: every kind, three days, one file sent twice, one gone from disk, paths in text the hub confirms or not
  const d3 = NOW - 3 * DAY, d1 = NOW - DAY;
  say("demo", d3, "Собери макет и пришли", "in");
  sent("demo", d3 + 60, `${WIN}\\landing-v2\\index.html`, fx.html);
  sent("demo", d3 + 120, `${WIN}\\shots\\hero-1440.png`, fx.wide);
  sent("demo", d3 + 180, `${WIN}\\notes\\panel-notes.md`, fx.md);
  sent("demo", d3 + 240, `${WIN}\\shots\\gone.png`, null);
  sent("demo", d3 + 300, `${WIN}\\notes\\old-spec.md`, null);
  say("demo", d1, "Вот ролики");
  sent("demo", d1 + 60, `${WIN}\\render\\clip-v1.webm`, fx.webm);
  sent("demo", d1 + 120, `${WIN}\\render\\master-prores.mov`, fx.mov);
  sent("demo", d1 + 180, `${WIN}\\render\\cut-final.mp4`, fx.broken);
  const own = push("demo", { ts: d1 + 600, kind: "in", id: "m-own", text: "[Image #1] так лучше", channel: "web", from: { kind: "owner" },
    attachments: [{ path: "C:\\hub\\attachments\\own\\image.png", name: "image.png", mime: "image/png", size: 1024 }] });
  disk.set(keyOf("C:\\hub\\attachments\\own\\image.png"), fx.tall);
  void own;
  sent("demo", today(9, 10), `${WIN}\\shots\\${"очень-длинное-имя-файла-с-кадром-для-проверки-переноса-строки-финальная-версия"}.png`, fx.square);
  sent("demo", today(9, 20), `${WIN}\\shots\\hero-1440.png`, fx.wide);   // the same file again: one tile, the newer
  const tx = { img: `${WIN}\\export\\cover-390.png`, md: `${WIN}\\docs\\flows.md`, video: `${WIN}\\render\\long-take.mp4`, fake: "C:\\nope\\fake.png" };
  say("demo", today(9, 30), `Готово: ${tx.img}, сценарии \`${tx.md}\`, черновик ${tx.video}. Пример пути ${tx.fake}`);
  verdict.set(keyOf(tx.img), { file: `/api/file?path=${encodeURIComponent(tx.img)}` });
  verdict.set(keyOf(tx.md), { open: `#/demo/${encodeURIComponent("docs/flows.md")}` });
  verdict.set(keyOf(tx.video), { open: `#/demo/${encodeURIComponent("render/long-take.mp4")}` });
  disk.set(keyOf(tx.img), fx.wide);
  disk.set(keyOf(tx.md), fx.md);

  // empty: talk, no files
  say("empty", NOW - 7200, "Привет", "in");
  say("empty", NOW - 7100, "Здравствуйте, чем помочь?");

  // many: 400 pictures over 40 days among 1100 text rows (three history pages of 500)
  const pics = [fx.wide, fx.tall, fx.square];
  for (let i = 0; i < 1500; i++) {
    const ts = NOW - 40 * DAY + i * (40 * DAY / 1500);
    if (i % 15 < 4) sent("many", ts, `${WIN}\\batch\\frame-${String(i).padStart(4, "0")}.${i % 3 === 2 ? "jpg" : "png"}`, pics[i % 3]);
    else say("many", ts, `строка ${i}`);
  }
  return S;
}

/* ---------- the stand-in server ---------- */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webm": "video/webm", ".mov": "video/quicktime",
  ".mp4": "video/mp4", ".md": "text/markdown; charset=utf-8", ".json": "application/json", ".woff2": "font/woff2", ".ico": "image/x-icon" };
const type = (p) => TYPES[path.extname(p).toLowerCase()] || "application/octet-stream";

// Switches of the stand (/__stand): the hub answers 500 to history, drops the connection, answers slowly.
const stand = { error: false, offline: false, slow: 0, added: 0 };
const ON = (v) => v === "1" || v === "on" || v === "true";

function standPage(url) {
  const st = (on) => (on ? "<b>вкл</b>" : "выкл");
  const a = (q, t) => `<a class="s" href="/__stand?${q}">${t}</a>`;
  const chat = (n, t) => `<li><a href="${url}/#/s/${n}" target="_blank">${n}</a>: ${t}</li>`;
  return `<!doctype html><meta charset="utf-8"><title>Media stand</title>
<style>body{font:15px/1.5 system-ui;margin:32px;max-width:720px}a.s{margin-left:12px}li{margin:4px 0}</style>
<h1>Стенд «Медиа»</h1><p>Страница ядра с выдуманными чатами, живой хаб не трогает. Открой чат, кнопка «Медиа» в шапке.</p>
<ul>${chat("demo", "все виды: картинки, webm, mov, битый mp4, html, md, файлы, которых нет на диске, пути из текста")}
${chat("empty", "чат без файлов")}${chat("many", "400 картинок на трёх страницах истории")}</ul>
<h2>Переключатели</h2><ul>
<li>Ошибка 500 на загрузке истории: ${st(stand.error)} ${a("error=1", "включить")}${a("error=0", "выключить")} (открой панель заново или нажми «Повторить»)</li>
<li>Офлайн, хаб рвёт связь на истории и ленте: ${st(stand.offline)} ${a("offline=1", "включить")}${a("offline=0", "выключить")}</li>
<li>Медленный ответ истории, 3 с: ${st(stand.slow > 0)} ${a("slow=3000", "включить")}${a("slow=0", "выключить")}</li>
<li>Новый файл в demo: ${a("add=img", "картинка")}${a("add=video", "видео")} (добавлено: ${stand.added})</li></ul>`;
}

function serve(chat, fx) {
  const clients = new Set();
  let seq = 5000, port = 0;
  const rev = () => Object.fromEntries(Object.entries(chat).map(([n, l]) => [n, l.length ? l[l.length - 1].rev : 0]));
  const row = (name) => ({ name, state: "idle", since: NOW - 3600, cwd: `${WIN}\\${name}`, kind: "work", role: name === "hub" ? "hub" : "agent",
    pending: [], shown: [], todos: [], requests: [], tools: [], answered: [], status: "idle", label: "", unread: false, icon: null,
    context: 1000, model: null, effort: null, info: {}, system: name === "hub", gist: null, recap: null, about: null, usage: {},
    background: [], waiting: null, attention: null, restarts: 0, retired: false, terminal: false, minihub: false, solo: false });
  const snapshot = () => ({
    seq, sessions: ["hub", "demo", "empty", "many"].map(row), catalog: {}, delegations: [], owner: { state: "here", lang: "ru" },
    messages: {}, schedule: [], browsers: [], queue: [], parallel: 0, budget: null, queue_paused: null, mcp_waits: [], mcp_logins: [],
    reactions: {}, layout: { rev: 1 }, limits: {}, account: {}, updates: [], update_check: {}, min_claude: "", private_modules: {},
    search_fields: {}, epoch: "e1", timeline_rev: rev(), feeds: {}, app_code: {}, timelines: {}, clock: {}, voice: false, jira: {},
    files_port: port, hub_title: "", hub_name: "demo", directions: [], direction_tasks: {}, version: "1.12.0",
    features: ["stream.delta2", "file.thumb"], upload: {}, context_limit: 200000, context_limit_for: {},
    extensions: [{ name: "media", main: "web/main.js", css: ["web/media.css"] }], plugins: [], plugin_api: "1.42", accounts: {},
    settings: [], commands: {}, code: { version: "1.12.0" }, bus: {},
  });
  const pushSnap = () => { seq += 1; const b = `event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`; for (const c of clients) c.write(b); };
  const json = (res, code, o) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(o)); };
  const file = (req, res, real, ct) => {
    const size = fs.statSync(real).size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
    if (m) {
      const a = m[1] ? +m[1] : 0, b = Math.min(m[2] ? +m[2] : size - 1, size - 1);
      res.writeHead(206, { "Content-Type": ct, "Content-Range": `bytes ${a}-${b}/${size}`, "Content-Length": b - a + 1, "Accept-Ranges": "bytes" });
      return fs.createReadStream(real, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, { "Content-Type": ct, "Content-Length": size, "Accept-Ranges": "bytes" });
    fs.createReadStream(real).pipe(res);
  };
  let page = null;
  const thePage = () => {
    if (page) return page;
    const sprite = fs.readFileSync(path.join(STATIC, "icons.svg"), "utf8").replace("<svg ", '<svg id="hub-icon-sprite" width="0" height="0" aria-hidden="true" style="position:absolute;pointer-events:none" ');
    return (page = fs.readFileSync(path.join(STATIC, "index.html"), "utf8")
      .replace("<!-- hub-icon-sprite -->", sprite).replaceAll('<use href="/static/icons.svg#', '<use href="#')
      .replace("<!-- plugin-styles -->", '<link rel="stylesheet" href="/ext/media/web/media.css" data-ext="media">'));
  };
  let i18n = null;
  const strings = () => {
    if (i18n) return i18n;
    const all = JSON.parse(fs.readFileSync(path.join(CODE, "i18n", "ru.json"), "utf8"));
    return (i18n = { lang: "ru", dir: "ltr", messages: Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith("web.") || k.startsWith("files."))), fallback: {} });
  };

  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"), q = u.searchParams, p = u.pathname;
    let body = "";
    for await (const c of req) body += c;
    const addRow = (session, r) => {   // a row in a chat, as a session would write it
      const list = chat[session];
      const at = 9000 + list.length + Math.floor(Math.random() * 1e6);
      const rr = { seq: at, k: list.length, rev: list[list.length - 1].rev + 1, ts: Date.now() / 1000, ...r };
      if (rr.kind === "file") { rr.path = ATT(at, rr.name); disk.set(keyOf(rr.path), r.real); delete rr.real; }
      list.push(rr);
      pushSnap();
    };
    if (p === "/__stand") {
      if (q.has("error")) stand.error = ON(q.get("error"));
      if (q.has("offline")) stand.offline = ON(q.get("offline"));
      if (q.has("slow")) stand.slow = Math.max(0, +q.get("slow") || 0);
      if (q.has("add")) {
        const n = ++stand.added, video = q.get("add") === "video", name = video ? `new-clip-${n}.webm` : `new-shot-${n}.png`;
        addRow("demo", { kind: "file", name, source: `${WIN}\\stand\\${name}`, caption: null, image: !video, video, real: video ? fx.webm : fx.tall });
      }
      if (q.size) { res.writeHead(303, { Location: "/__stand" }); return res.end(); }
      res.writeHead(200, { "Content-Type": TYPES[".html"], "Cache-Control": "no-store" });
      return res.end(standPage(`http://127.0.0.1:${port}`));
    }
    if (p === "/api/history" || p === "/api/timeline") {
      if (stand.offline) return req.socket.destroy();
      if (stand.slow) await new Promise((ok) => setTimeout(ok, stand.slow));
      if (stand.error && p === "/api/history") return json(res, 500, {});
    }
    if (req.method === "POST") {
      if (p === "/__add") {   // the test adds a row to a chat, as a session would
        const { session, row: r } = JSON.parse(body);
        addRow(session, r);
        return json(res, 200, { ok: true });
      }
      if (p === "/api/paths") {
        const items = (JSON.parse(body || "{}").items || []).slice(0, 500);
        return json(res, 200, { items: items.map((it) => verdict.get(keyOf(it.path)) || {}) });
      }
      return json(res, 200, { ok: true });
    }
    if (p === "/" || p === "/index.html") { res.writeHead(200, { "Content-Type": TYPES[".html"] }); return res.end(thePage()); }
    if (p === "/i18n.json") return json(res, 200, strings());
    if (p.startsWith("/static/")) {
      const real = path.join(STATIC, decodeURIComponent(p.slice(8)));
      if (!real.startsWith(STATIC) || !fs.existsSync(real) || !fs.statSync(real).isFile()) return json(res, 404, { error: "no file" });
      return file(req, res, real, type(real));
    }
    if (p.startsWith("/vendor/")) { const real = path.join(VENDOR, path.basename(p)); return fs.existsSync(real) ? file(req, res, real, type(real)) : json(res, 404, {}); }
    if (p.startsWith("/ext/media/")) {
      const real = path.join(ROOT, decodeURIComponent(p.slice("/ext/media/".length)));
      if (!real.startsWith(ROOT) || !fs.existsSync(real)) return json(res, 404, { error: "no file" });
      res.setHeader("Cache-Control", "no-store");
      return file(req, res, real, type(real));
    }
    if (p === "/api/stream") {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" });
      res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 5000);
      req.on("close", () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (p === "/api/snapshot") return json(res, 200, snapshot());
    if (p === "/api/themes") return json(res, 200, { themes: [] });
    if (p === "/api/history") {
      const list = chat[q.get("session")] || [], before = +q.get("before") || 1e12, n = +q.get("n") || 100;
      const older = list.filter((r) => r.seq < before), items = older.slice(-n);
      return json(res, 200, { items, more: older.length > items.length, building: false });
    }
    if (p === "/api/timeline") {
      const list = chat[q.get("session")] || [], since = +q.get("since") || 0;
      const items = since ? list.filter((r) => r.rev > since) : list.slice(-100);
      return json(res, 200, { epoch: "e1", rev: list.length ? list[list.length - 1].rev : 0, full: !since, older: !since && list.length > 100, items });
    }
    if (p === "/api/file") {
      const want = q.get("path") || "", real = disk.get(keyOf(want));
      if (!real || !fs.existsSync(real)) return json(res, 404, { error: "no file" });
      return file(req, res, real, type(real));
    }
    if (p === "/open") {   // "Files" (the same port here): enough to see where the new tab went
      res.writeHead(200, { "Content-Type": TYPES[".html"] });
      return res.end(`<!doctype html><title>Files</title><p id="opened">${(q.get("path") || "").replace(/[<&]/g, "")}</p>`);
    }
    if (p.startsWith("/api/")) return json(res, 200, {});
    json(res, 404, { error: "no page" });
  });
  return new Promise((ok) => srv.listen(SERVE ? +(process.env.PORT || 0) : 0, "127.0.0.1", () => {
    port = srv.address().port;
    ok({ port, url: `http://127.0.0.1:${port}`, close: () => { for (const c of clients) c.destroy(); srv.closeAllConnections?.(); return new Promise((r) => srv.close(r)); } });
  }));
}

/* ---------- runner ---------- */
const results = [];
let cur = null;   // the page of the running step: a screenshot of it on a failure
async function step(name, fn) {
  if (ONLY.length && !ONLY.some((o) => name.includes(o))) return;
  const t0 = Date.now();
  try { await fn(); results.push([true, name, Date.now() - t0]); console.log(`ok   ${name} (${Date.now() - t0} ms)`); }
  catch (e) {
    if (cur && !cur.isClosed()) {
      await cur.screenshot({ path: path.join(SHOTS, `fail-${results.length + 1}.png`) }).catch(() => {});
      if (process.env.DEBUG) console.log(await cur.evaluate(() => (document.querySelector("#app > .side")?.outerHTML || "no .side").slice(0, 1500)).catch(() => ""));
    }
    results.push([false, name, Date.now() - t0, e]); console.log(`FAIL ${name}\n     ${String(e?.message || e).split("\n").slice(0, 6).join("\n     ")}`); }
}
const expect = (cond, what) => { if (!cond) throw new Error(what); };

const fx = fixtures();
const chat = chats(fx);
const srv = await serve(chat, fx);
if (SERVE) {
  console.log(`Media stand: ${srv.url}/#/s/demo  (chats: demo, empty, many)`);
  console.log(`switches (error 500, offline, slow, a new file): ${srv.url}/__stand`);
  console.log("held until stopped: Ctrl+C or kill");
  const stop = async () => { await srv.close(); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  await new Promise(() => {});
}
const browser = await chromium.launch({ headless: true });
const errors = [];

async function openPage({ width = 1440, height = 900, mobile = false, session = "demo", open = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, locale: "ru-RU", colorScheme: "light", reducedMotion: "reduce" });
  if (open && !mobile) await ctx.addInitScript(() => { if (!sessionStorage.getItem("mp-init")) { localStorage.setItem("hub.media.open", "1"); sessionStorage.setItem("mp-init", "1"); } });
  const page = cur = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${session}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`${session}: ${m.text()}`); });
  await page.goto(`${srv.url}/#/s/${session}`);
  await page.waitForSelector(".slot-session-header .mp-btn", { timeout: 15000 });
  return { ctx, page };
}
const panel = (page) => page.locator(".mp");
const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(SHOTS, name), ...opts });
const add = (session, row) => fetch(`${srv.url}/__add`, { method: "POST", body: JSON.stringify({ session, row }) });

try {
  await step("desktop: the button opens the panel with every kind of file, newest day first", async () => {
    const { ctx, page } = await openPage({ open: false });
    expect(!(await page.locator(".mp").count()), "the panel is closed until the button is pressed");
    await page.locator(".mp-btn").click();
    await page.waitForSelector(".mp .grid3 .tile");
    await page.waitForFunction(() => document.querySelectorAll(".mp .tile").length >= 7 && document.querySelector(".mp .t-ph .ic") !== null);
    const days = await page.locator(".mp-day").allInnerTexts();
    expect(days[0] === "Сегодня" && days[1] === "Вчера" && days.length === 3, `days: ${days}`);
    const chips = await page.locator(".mp-chip").allInnerTexts();
    expect(chips.map((c) => c.replace(/\s+/g, "")).join("|") === "Все13|Картинки5|Видео4|HTML1|MD3", `chips: ${chips.join("|")}`);
    expect((await page.locator(".mp-btn").getAttribute("aria-pressed")) === "true", "button pressed");
    expect(!(await panel(page).getByText("fake.png").count()), "a path the hub would not open is not shown");
    expect((await page.locator('.mp [title$="hero-1440.png"]').count()) === 1, "a file sent twice shows once");
    const why = () => page.evaluate(() => JSON.stringify({ titles: [...document.querySelectorAll(".mp .r-title")].map((n) => n.textContent), miss: [...document.querySelectorAll(".mp .tile.miss, .mp .mp-row.miss")].map((n) => n.title || n.textContent.slice(0, 40)), rows: [...document.querySelectorAll(".mp .mp-row")].map((n) => n.className + ":" + n.textContent.slice(0, 50)), md: performance.getEntriesByType("resource").filter((e) => /\.md/.test(decodeURIComponent(e.name))).map((e) => decodeURIComponent(e.name).slice(-60) + " " + e.responseStatus) }));
    await page.waitForFunction(() => [...document.querySelectorAll(".mp .r-title")].some((n) => n.textContent.includes("Как устроена панель")), null, { timeout: 8000 }).catch(async () => { throw new Error("md title never came: " + await why()); });
    await page.waitForFunction(() => [...document.querySelectorAll(".mp .tile.miss, .mp .mp-row.miss")].length === 2, null, { timeout: 8000 }).catch(async () => { throw new Error("two gone files not marked: " + await why()); });
    await page.waitForFunction(() => document.querySelectorAll(".mp .tile img").length >= 5 && [...document.querySelectorAll(".mp .tile img")].every((i) => i.complete), null, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector(".mp .t-dur") !== null, null, { timeout: 15000 });
    await page.waitForTimeout(400);
    await shot(page, "build-1440.png");
    await page.locator(".mp .tile").first().hover();
    await page.waitForTimeout(250);
    await shot(page, "build-hover.png");
    await ctx.close();
  });

  await step("the core folds the panel with its divider: our button is the only opener and opens it again", async () => {
    const { ctx, page } = await openPage();
    await page.waitForSelector(".mp .tile");
    await page.locator("#app > .grip.right").click();
    await page.waitForFunction(() => document.querySelector("#app > .side").hidden);
    expect((await page.locator(".mp-btn").getAttribute("aria-pressed")) === "false", "button released");
    expect(!(await page.locator(".side-toggle", { hasText: "Медиа" }).count()), "no second Media opener from the core");
    await page.locator(".mp-btn").click();
    await page.waitForSelector(".mp .tile");
    expect(!(await page.locator("#app > .side").evaluate((n) => n.hidden)), "open again");
    await ctx.close();
  });

  await step("long name: the extension stays visible, nothing spills out of the panel", async () => {
    const { ctx, page } = await openPage();
    await page.waitForSelector(".mp .tile");
    const over = await page.evaluate(() => { const m = document.querySelector(".mp .mp-body"); return m.scrollWidth - m.clientWidth; });
    expect(over <= 0, `the list scrolls sideways by ${over}px`);
    const tile = page.locator('.mp .tile[title*="очень-длинное"]');
    expect(await tile.count() === 1, "long-named tile");
    const cap = await tile.locator(".t-cap").evaluate((n) => [n.scrollWidth > n.clientWidth, getComputedStyle(n).textOverflow]);
    expect(cap[1] === "ellipsis" || !cap[0], `caption overflow: ${cap}`);
    await ctx.close();
  });

  await step("lightbox: picture, arrows, a video that plays, a .mov the browser cannot play, a broken mp4, Esc back to the tile", async () => {
    const { ctx, page } = await openPage();
    await page.waitForSelector(".mp .tile img");
    const first = page.locator('.mp .tile[data-act="lb"]').first();
    const firstId = await first.getAttribute("data-id");
    await first.click();
    const lb = page.locator("#mp-lightbox");
    await lb.waitFor();
    await page.waitForFunction(() => document.querySelector("#mp-lightbox img.lb-media")?.naturalWidth > 0);
    expect((await lb.locator(".lb-n").innerText()) === "1 из 7", `counter: ${await lb.locator(".lb-n").innerText()}`);
    const inMain = await page.evaluate(() => { const a = document.querySelector("#mp-lightbox").getBoundingClientRect(), m = document.querySelector("#app > main").getBoundingClientRect(); return Math.abs(a.left - m.left) < 2 && Math.abs(a.width - m.width) < 2; });
    expect(inMain, "the viewer covers the chat window, not the panel");
    await shot(page, "build-lightbox.png");
    const seen = {};
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("ArrowRight");
      const name = await lb.locator(".lb-name").innerText();
      if (/clip-v1\.webm$/.test(name)) { await page.waitForFunction(() => document.querySelector("#mp-lightbox video")?.readyState >= 2, null, { timeout: 10000 }); seen.webm = true; }
      if (/\.mov$/.test(name)) { await lb.getByText("Браузер не воспроизводит этот формат").waitFor({ timeout: 10000 }); seen.mov = true; await shot(page, "build-lightbox-mov.png"); }
      if (/cut-final\.mp4$/.test(name)) { await lb.getByText("Видео не воспроизводится").waitFor({ timeout: 10000 }); seen.broken = true; }
    }
    expect(seen.webm && seen.mov && seen.broken, `video cases: ${JSON.stringify(seen)}`);
    expect(await lb.locator(".lb-next").isDisabled(), "the last item has no next");
    await page.keyboard.press("Escape");
    await lb.waitFor({ state: "detached" });
    expect(await page.locator(".mp").count() === 1, "Esc closes only the viewer");
    const back = await page.evaluate(() => document.activeElement?.dataset?.id);
    expect(back, "focus returns to a tile");
    void firstId;
    await ctx.close();
  });

  await step("a video tile with no preview names its file: name, then the format below", async () => {
    const { ctx, page } = await openPage();
    await page.waitForSelector(".mp .tile");
    for (const [file, base, ext] of [["master-prores.mov", "master-prores", "MOV"], ["cut-final.mp4", "cut-final", "MP4"]]) {
      const t = page.locator(`.mp .tile[title$="${file}"]`);
      await t.locator(".t-ph .t-nm").waitFor({ timeout: 20000 }).catch(async () => { throw new Error(`${file}: no name on the tile, it says "${(await t.innerText()).trim()}"`); });
      const [nm, sm] = [await t.locator(".t-nm").innerText(), await t.locator(".t-ph small").innerText()];
      expect(nm === base && sm === ext, `${file}: "${nm}" / "${sm}"`);
    }
    await page.locator(".mp .mp-day", { hasText: "Вчера" }).scrollIntoViewIfNeeded();
    await shot(page, "build-video-names.png");
    await shot(page, "build-video-names-tiles.png", { clip: await page.locator(".mp .dgrp", { hasText: "Вчера" }).boundingBox() });
    await ctx.close();
  });

  await step("a file gone from disk: the tile says so and the viewer says so", async () => {
    const { ctx, page } = await openPage();
    const miss = page.locator('.mp .tile.miss');
    await miss.waitFor({ timeout: 10000 });
    expect((await miss.innerText()).includes("Нет на диске"), "tile text");
    await miss.click();
    await page.locator("#mp-lightbox").getByText("Файла больше нет на диске").waitFor();
    await page.keyboard.press("Escape");
    expect((await page.locator(".mp .mp-row.miss").innerText()).includes("Нет на диске"), "the md gone from disk");
    await ctx.close();
  });

  await step("HTML and MD open in Files in a new tab; a path from text goes there too", async () => {
    const { ctx, page } = await openPage();
    await page.waitForSelector(".mp .mp-row");
    for (const [sel, want] of [['.mp .mp-row[title$="index.html"]', "landing-v2"], ['.mp .mp-row[title$="panel-notes.md"]', "panel-notes.md"]]) {
      const [tab] = await Promise.all([ctx.waitForEvent("page"), page.locator(sel).click()]);
      await tab.waitForLoadState();
      expect(tab.url().includes("/open?path=") && decodeURIComponent(tab.url()).includes(want), `opened ${tab.url()}`);
      expect(await tab.evaluate(() => window.opener === null), "the new tab has no opener");
      await tab.close();
    }
    const [tab] = await Promise.all([ctx.waitForEvent("page"), page.locator('.mp .mp-row[title$="flows.md"]').click()]);
    expect(tab.url().includes("#/demo/"), `text path opened ${tab.url()}`);
    await tab.close();
    const vt = page.locator('.mp a.tile[title$="long-take.mp4"]');
    expect((await vt.innerText()).includes("В «Файлах»"), "a video named in text opens in Files");
    await ctx.close();
  });

  await step("the browser blocks the new tab: a notice with an Open link, the panel stays", async () => {
    const { ctx, page } = await openPage();
    await page.waitForSelector(".mp .mp-row");
    await page.evaluate(() => { window.open = () => null; });
    await page.locator('.mp .mp-row[title$="index.html"]').click();
    const toast = page.locator(".mp .toast");
    await toast.waitFor();
    expect((await toast.innerText()).includes("Браузер заблокировал новую вкладку"), "toast text");
    expect((await toast.locator('a[data-act="toast-open"]').getAttribute("href")).includes("/open?path="), "the Open link");
    await shot(page, "build-blocked.png");
    await toast.locator('[data-act="toast-x"]').click();
    await toast.waitFor({ state: "detached" });
    await ctx.close();
  });

  await step("filter by type keeps the days and the viewer goes only through that type", async () => {
    const { ctx, page } = await openPage();
    await page.waitForSelector(".mp .mp-chip");
    await page.locator('.mp-chip[data-k="video"]').click();
    const tiles = await page.locator(".mp .tile").count();
    expect(tiles === 4 && !(await page.locator(".mp .mp-row").count()), `video only: ${tiles}`);
    await page.locator('.mp .tile[data-act="lb"]').first().click();
    expect((await page.locator("#mp-lightbox .lb-n").innerText()) === "1 из 3", "3 videos the hub serves");
    await page.keyboard.press("Escape");
    await ctx.close();
  });

  await step("a new file while the panel is open: it comes on top with a New mark", async () => {
    const { ctx, page } = await openPage();
    await page.waitForSelector(".mp .tile img");
    await add("demo", { kind: "file", name: "fresh-shot.png", source: `${WIN}\\shots\\fresh-shot.png`, caption: null, image: true, video: false, real: fx.tall });
    const fresh = page.locator('.mp .tile[title$="fresh-shot.png"]');
    await fresh.waitFor({ timeout: 10000 });
    expect(await fresh.locator(".t-new").count() === 1, "New mark");
    expect((await page.locator(".mp .tile").first().getAttribute("title")).endsWith("fresh-shot.png"), "on top");
    await shot(page, "build-new.png");
    await page.locator(".mp-btn").click();   // closing the panel clears the marks
    await page.locator(".mp-btn").click();
    await page.waitForSelector(".mp .tile");
    expect(!(await page.locator(".mp .t-new").count()), "marks cleared after the panel was closed");
    await ctx.close();
  });

  await step("empty chat: a plain empty state, no filter", async () => {
    const { ctx, page } = await openPage({ session: "empty" });
    await page.locator(".mp .mp-empty").waitFor();
    expect((await page.locator(".mp .mp-empty").innerText()).includes("В этом чате пока нет файлов"), "text");
    expect(!(await page.locator(".mp-chip").count()), "no chips");
    await shot(page, "build-empty.png");
    await ctx.close();
  });

  await step("hundreds of files: collected over history pages, the list grows by 60 as it scrolls", async () => {
    const { ctx, page } = await openPage({ session: "many" });
    await page.waitForSelector(".mp .tile");
    await page.waitForFunction(() => document.querySelector('.mp-chip[data-k="all"] .n')?.textContent === "400", null, { timeout: 15000 });
    const saw = await page.evaluate(() => performance.getEntriesByType("resource").some((e) => e.name.includes("/api/history") && /before=\d+/.test(e.name) && !e.name.includes("before=1000000000000")));
    expect(saw, "older pages were asked for");
    const n0 = await page.locator(".mp .tile").count();
    expect(n0 === 60, `first part: ${n0}`);
    for (let i = 0; i < 3; i++) { await page.locator(".mp .mp-body").evaluate((b) => b.scrollTo(0, b.scrollHeight)); await page.waitForTimeout(300); }
    const n1 = await page.locator(".mp .tile").count();
    expect(n1 >= 180, `after scrolling: ${n1}`);
    await ctx.close();
  });

  await step("slow answer: the skeleton holds the place, then the files", async () => {
    const { ctx, page } = await openPage({ open: true });
    await ctx.close();
    const c2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ru-RU", reducedMotion: "reduce" });
    await c2.addInitScript(() => localStorage.setItem("hub.media.open", "1"));
    await c2.route("**/api/history?*", async (r) => { if (r.request().url().includes("before=1000000000000&n=500")) await new Promise((ok) => setTimeout(ok, 2500)); await r.continue(); });
    const p2 = await c2.newPage();
    await p2.goto(`${srv.url}/#/s/demo`);
    await p2.locator(".mp .mp-skel").waitFor({ timeout: 10000 });
    await shot(p2, "build-loading.png");
    await p2.locator(".mp .tile").first().waitFor({ timeout: 10000 });
    expect(!(await p2.locator(".mp .mp-skel").count()), "skeleton gone");
    await c2.close();
    void page;
  });

  await step("500 from the hub: an error with Retry, Retry brings the files", async () => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ru-RU", reducedMotion: "reduce" });
    await c.addInitScript(() => localStorage.setItem("hub.media.open", "1"));
    let fail = true;
    await c.route("**/api/history?*", (r) => (fail && r.request().url().includes("n=500") ? r.fulfill({ status: 500, body: "{}" }) : r.continue()));
    const p = await c.newPage();
    await p.goto(`${srv.url}/#/s/demo`);
    const err = p.locator('.mp [role="alert"]');
    await err.waitFor({ timeout: 10000 });
    expect((await err.innerText()).includes("Список файлов не загрузился"), "error text");
    await shot(p, "build-error.png");
    fail = false;
    await err.locator('[data-act="retry"]').click();
    await p.locator(".mp .tile").first().waitFor({ timeout: 10000 });
    await c.close();
  });

  await step("stand switches: error 500, offline and a new file from /__stand, as a person at the stand would", async () => {
    const sw = async (q) => { const r = await fetch(`${srv.url}/__stand?${q}`, { redirect: "manual" }); expect(r.status === 303, `/__stand?${q}: ${r.status}`); };
    const page0 = await (await fetch(`${srv.url}/__stand`)).text();
    expect(page0.includes("#/s/demo") && page0.includes("error=1") && page0.includes("offline=1"), "the switches page");
    try {
      await sw("error=1");
      const { ctx, page } = await openPage();
      const err = page.locator('.mp [role="alert"]');
      await err.waitFor({ timeout: 10000 });
      await sw("error=0");
      await err.locator('[data-act="retry"]').click();
      await page.locator(".mp .tile img").first().waitFor({ timeout: 10000 });
      await sw("offline=1");
      await sw("add=img");
      await page.locator(".mp").getByText("Нет связи с хабом").waitFor({ timeout: 10000 });
      await sw("offline=0");
      await page.locator('.mp .tile[title$="new-shot-1.png"]').waitFor({ timeout: 15000 });
      await ctx.close();
    } finally { await sw("error=0&offline=0&slow=0"); }
  });

  await step("no connection while open: a note, what loaded stays; back online the missed file comes", async () => {
    const { ctx, page } = await openPage();
    await page.waitForSelector(".mp .tile img");
    await ctx.route("**/api/timeline?*", (r) => r.abort());
    await add("demo", { kind: "file", name: "while-offline.png", source: `${WIN}\\shots\\while-offline.png`, caption: null, image: true, video: false, real: fx.wide });
    await page.locator(".mp").getByText("Нет связи с хабом").waitFor({ timeout: 10000 });
    expect(await page.locator(".mp .tile").count() >= 7, "what loaded stays");
    await shot(page, "build-offline.png");
    await ctx.unroute("**/api/timeline?*");
    await page.locator('.mp .tile[title$="while-offline.png"]').waitFor({ timeout: 15000 });
    expect(!(await page.locator(".mp").getByText("Нет связи с хабом").count()), "note gone");
    await ctx.close();
  });

  await step("reload: the panel stays open and fills again", async () => {
    const { ctx, page } = await openPage();
    await page.waitForSelector(".mp .tile");
    await page.reload();
    await page.locator(".mp .tile").first().waitFor({ timeout: 15000 });
    expect((await page.locator(".mp-btn").getAttribute("aria-pressed")) === "true", "still pressed");
    await ctx.close();
  });

  await step("phone 390: the button in the header, the panel over the chat, the viewer full screen, Esc steps back", async () => {
    const { ctx, page } = await openPage({ width: 390, height: 844, mobile: true });
    const btn = page.locator(".mp-btn");
    const box = await btn.boundingBox();
    expect(box && box.width >= 44 && box.height >= 44, `tap target ${JSON.stringify(box)}`);
    await btn.click();
    await page.locator(".mp .tile img").first().waitFor({ timeout: 10000 });
    await page.waitForFunction(() => [...document.querySelectorAll(".mp .tile img")].every((i) => i.complete));
    await page.waitForTimeout(400);
    await shot(page, "build-390.png");
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over <= 0, `page scrolls sideways by ${over}px`);
    await page.locator('.mp .tile[data-act="lb"]').first().tap();
    const lb = page.locator("#mp-lightbox");
    await lb.waitFor();
    const r = await lb.boundingBox();
    expect(r.width >= 389 && r.height >= 840, `full screen viewer ${JSON.stringify(r)}`);
    await shot(page, "build-390-lightbox.png");
    await page.keyboard.press("Escape");
    await lb.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".mp"), null, { timeout: 5000 });
    await ctx.close();
  });
} finally {
  await browser.close();
  await srv.close();
}

const bad = results.filter((r) => !r[0]);
if (errors.length) console.log(`\npage errors:\n  ${[...new Set(errors)].slice(0, 15).join("\n  ")}`);
console.log(`\n${results.length - bad.length} of ${results.length} passed; screenshots: ${SHOTS}`);
process.exit(bad.length || errors.some((e) => /media|main\.js|model\.js/.test(e)) ? 1 : 0);
