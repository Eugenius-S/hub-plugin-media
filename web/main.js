// "Media": a right-hand panel with the pictures, videos, HTML and MD files of the open chat, newest first.
// On opening it reads one part of the chat (the newest files); older ones only on "Find older", with a visible stop.
// Pictures and videos, sent or named in text, open in a viewer over the chat window; HTML and MD open in "Files".
import { Store, keyOf, lbSeq, counts, byDay, whenLabel, nameParts, title, plural, fmtDur, FILE_EXTS } from "./model.js";
import { ICONS } from "./icons.js";

// FILES_N rows with files from the hub's files API (1.44); HIST_N rows of the plain history on an older hub
const PAGE = 60, FILES_N = 100, HIST_N = 500, FIND = 30, KEY = "hub.media.open";
const STR = {
  ru: {
    btn: "Медиа", title: "Медиа", close: "Закрыть панель «Медиа»", chips: "Тип файлов", all: "Все",
    img: "Картинки", video: "Видео", html: "HTML", md: "MD",
    collect: "Ищу файлы в старых сообщениях", building: "Хаб готовит историю чата",
    scanned: ["сообщение просмотрено", "сообщения просмотрено", "сообщений просмотрено"], found: "найдено {n}",
    stop: "Стоп", older: "Найти старее", older_p: "Показаны файлы из свежих сообщений", older_err: "Старые файлы не загрузились",
    offline: "Нет связи с хабом", offline_p: "Показываю то, что загрузилось. Новые файлы появятся, когда связь вернётся.",
    loading: "Загружаю файлы", error: "Список файлов не загрузился", error_p: "Файлы в чате на месте", retry: "Повторить",
    empty: "В этом чате пока нет файлов", empty_p: "Картинки, видео, HTML и MD из чата соберутся здесь",
    empty_more: "В свежих сообщениях файлов нет",
    blocked: "Браузер заблокировал новую вкладку", open: "Открыть", toast_x: "Закрыть уведомление", more: "Показываю ещё",
    new: "Новый", new_pill: ["новый файл", "новых файла", "новых файлов"], in_files: "В «Файлах»",
    no_preview: "Нет превью", a_video: "Видео", a_img: "Картинка",
    row_aria: "{t}, {w}, откроется в новой вкладке", lb: "Просмотр: {n}", lb_close: "Закрыть просмотр",
    lb_prev: "Предыдущий файл", lb_next: "Следующий файл", lb_open: "Открыть в «Файлах»", lb_tab: "Открыть в новом окне",
    lb_of: "{i} из {n}", lb_gone: "Файла больше нет на диске", lb_format: "Браузер не воспроизводит этот формат",
    lb_noplay: "Видео не воспроизводится", lb_img: "Картинка не загрузилась",
  },
  en: {
    btn: "Media", title: "Media", close: "Close the Media panel", chips: "File type", all: "All",
    img: "Images", video: "Video", html: "HTML", md: "MD",
    collect: "Looking for files in older messages", building: "The hub is preparing the chat history",
    scanned: ["message read", "messages read", "messages read"], found: "{n} found",
    stop: "Stop", older: "Find older", older_p: "Files from recent messages are shown", older_err: "Older files did not load",
    offline: "No connection to the hub", offline_p: "Showing what has loaded. New files appear when the connection is back.",
    loading: "Loading files", error: "The file list did not load", error_p: "The files in the chat are in place", retry: "Retry",
    empty: "No files in this chat yet", empty_p: "Images, videos, HTML and MD from the chat gather here",
    empty_more: "No files in recent messages",
    blocked: "The browser blocked the new tab", open: "Open", toast_x: "Close the notice", more: "Showing more",
    new: "New", new_pill: ["new file", "new files", "new files"], in_files: "In Files",
    no_preview: "No preview", a_video: "Video", a_img: "Image",
    row_aria: "{t}, {w}, opens in a new tab", lb: "Viewing: {n}", lb_close: "Close the viewer",
    lb_prev: "Previous file", lb_next: "Next file", lb_open: "Open in Files", lb_tab: "Open in a new window",
    lb_of: "{i} of {n}", lb_gone: "The file is no longer on disk", lb_format: "The browser does not play this format",
    lb_noplay: "The video does not play", lb_img: "The image did not load",
  },
};
const ICON = { img: "image", video: "video", html: "code-file", md: "document" };
const CHIPS = ["all", "img", "video", "html", "md"];

let hub, S, LANG = "en", OPEN = false, LB = null, CUR = "";
// "files": the hub's /api/history/files (only rows with files); "history": an older hub, plain history pages; null: not asked yet
let API = null;
const narrow = matchMedia("(max-width: 760px)");
const states = new Map();   // session -> panel state
const ctxs = new Map();     // session -> the last ctx of its aside slot
const STOP = new Error("stopped");

const enc = encodeURIComponent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]);
const ic = (n, cls = "") => `<svg class="ic${cls ? " " + cls : ""}" viewBox="0 0 24 24" aria-hidden="true">${(ICONS[n] || []).map((d) => `<path d="${d}"/>`).join("")}</svg>`;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
// the core 1.44+ tells a plugin whether its panel is open and redraws it on request; older cores do neither
const sideApi = () => (hub?.capabilities?.asidePanel || 0) >= 1;

function st(name) {
  let P = states.get(name);
  if (!P) states.set(name, (P = {
    name, store: new Store(), load: "idle", offline: false, chip: "all", shown: PAGE, root: null, html: "",
    missing: new Set(), thumbFail: new Set(), frames: new Map(), frameFail: new Set(), meta: new Map(), titles: new Map(),
    checked: new Set(), blocked: null, rev: 0, epoch: "", busy: false, liveBusy: false, retryAt: 0,
    verifying: false, verifyAt: 0, cursor: 1e12, more: false, building: false, older: null, olderErr: false,
  }));
  return P;
}
// a file gone from disk is not the chat's file any more: not shown, not counted, not stepped through
const allFiles = (P) => P.store.files().filter((f) => !P.missing.has(f.id));
const shownList = (P) => (P.chip === "all" ? allFiles(P) : allFiles(P).filter((f) => f.kind === P.chip));
const byId = (P, id) => P.store.files().find((f) => f.id === id);
// the panel is on screen for this chat: only then it reads the hub
const panelOpen = (name) => { const c = ctxs.get(name); return OPEN && (!sideApi() || !c?.isOpen || c.isOpen()); };
const wanted = (P) => panelOpen(P.name) && !!P.root?.isConnected;

/* ---------- the hub's addresses ---------- */
// where the hub's Files live: the page's own address of them first (the core and the mobile apps write it), else from the location
const FILES = () => (typeof window.__hubFilesOrigin === "string" && window.__hubFilesOrigin ? window.__hubFilesOrigin.replace(/\/+$/, "")
  : `${location.protocol}//${location.hostname}:${hub.snapshot()?.files_port || 8788}`);
const fileUrl = (f, w) => `/api/file?path=${enc(f.path)}${w ? `&w=${w}` : ""}`;
// a picture or video: through the hub's own file address; a path from text the hub only opens (a video) — from "Files"
const mediaUrl = (f, w) => (f.src === "text" && !f.via?.file ? `${FILES()}/raw?path=${enc(f.path)}` : fileUrl(f, w));
function openUrl(f) {   // "Files" in a new tab: the source of a sent file, its copy in the attachments if the source is gone
  if (f.src === "text") return f.via?.open ? `${FILES()}/${f.via.open}` : `${FILES()}/open?path=${enc(f.path)}`;
  return `${FILES()}/open?path=${enc(f.source)}` + (f.source !== f.path ? `&alt=${enc(f.path)}` : "");
}

async function getJSON(url, ms = 20000) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { headers: { "X-Hub": "1" }, signal: ac.signal });
    if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
    return await r.json();
  } finally { clearTimeout(timer); }
}

/* ---------- data: one part on opening, older parts only on "Find older" ---------- */
// One part older than `before`. The hub's files API is taken by its answer (files: true), not by its version: an older
// hub answers 404 (or {} for any /api/ path), and then the plain history serves, HIST_N rows a part.
async function fetchPart(P, before) {
  if (API !== "history") {
    try {
      const r = await getJSON(`/api/history/files?session=${enc(P.name)}&before=${before}&n=${FILES_N}&ext=${FILE_EXTS.join(",")}`);
      if (r && r.files === true) { API = "files"; return r; }
      API = "history";
    } catch (e) {
      if (e.status !== 404) throw e;
      API = "history";
    }
  }
  return getJSON(`/api/history?session=${enc(P.name)}&before=${before}&n=${HIST_N}`);
}

// A part, waiting while the hub builds the history (it answers "building" with nothing yet): for as long as the panel
// is open, with a note on screen; a closed panel stops the wait.
async function part(P, before) {
  let wait = 600;
  for (;;) {
    if (!wanted(P)) throw STOP;
    const r = await fetchPart(P, before);
    const items = r.items || [];
    if (r.building && !items.length) {
      if (!P.building) { P.building = true; paint(P); }
      await sleep(wait);
      wait = Math.min(3000, Math.round(wait * 1.5));
      continue;
    }
    P.building = false;
    return r;
  }
}

function took(P, r, before) {
  const items = r.items || [];
  P.store.add(items);
  let low = before;
  for (const x of items) if (x.seq < low) low = x.seq;
  P.more = !!r.more && items.length > 0 && low < before;
  P.cursor = low;
  verify(P);
  precheck(P);
  return items.length;
}

async function load(P) {
  if (P.busy) return;
  P.busy = true;
  P.load = "loading";
  const snap = hub.snapshot() || {};
  P.rev = Number(snap.timeline_rev?.[P.name]) || 0;   // what is newer than this comes through the timeline
  P.epoch = snap.epoch || "";
  paint(P);
  try {
    await sleep(0);   // the core puts the panel's node on the page after render(): read once it is there
    took(P, await part(P, 1e12), 1e12);
    P.store.loaded();   // from here on a file that arrives live is "new"
    P.load = "ok";
    P.offline = false;
  } catch (e) {
    P.load = e === STOP ? "idle" : "error";
  }
  P.building = false;
  P.busy = false;
  paint(P);
}

// "Find older": parts older than what is loaded, until FIND more files are found, the history ends or Stop is pressed
async function older(P) {
  if (P.busy || !P.more || P.load !== "ok") return;
  P.busy = true;
  P.olderErr = false;
  const start = allFiles(P).length;
  P.older = { found: 0, scanned: 0, stop: false };
  paint(P);
  try {
    while (P.more && !P.older.stop && P.older.found < FIND) {
      const r = await part(P, P.cursor);
      if (P.older.stop) { took(P, r, P.cursor); break; }
      P.older.scanned += took(P, r, P.cursor);
      P.older.found = Math.max(0, allFiles(P).length - start);
      paint(P);
    }
  } catch (e) {
    if (e !== STOP) P.olderErr = true;
  }
  P.older = null;
  P.building = false;
  P.busy = false;
  paint(P);
}

// hub.redraw() does not redraw the panel, and no new snapshot may come while the hub is away: the plugin asks again itself
function retry(P, ms) {
  clearTimeout(P.retryTimer);
  P.retryTimer = setTimeout(() => { if (wanted(P)) live(P, hub.snapshot()); }, ms);
}

function live(P, snap) {
  if (P.load !== "ok") return;
  if (P.store.pending().length && !P.verifying && Date.now() > P.verifyAt) verify(P);
  const rev = Number(snap?.timeline_rev?.[P.name]) || 0;
  if ((rev <= P.rev && !P.offline) || P.liveBusy || Date.now() < P.retryAt) return;
  P.liveBusy = true;
  getJSON(`/api/timeline?session=${enc(P.name)}&since=${P.rev}&epoch=${enc(P.epoch)}`)
    .then((r) => {
      P.epoch = r.epoch || P.epoch;
      P.rev = Math.max(P.rev, Number(r.rev) || rev);
      P.store.add(r.items || [], { live: true });
      P.offline = false;
      verify(P);
      precheck(P);
      paint(P);
    })
    .catch(() => { P.offline = true; P.retryAt = Date.now() + 5000; retry(P, 5100); paint(P); })
    .finally(() => { P.liveBusy = false; });
}

// Paths named in the text: shown only where the hub would open them (/api/paths, as the chat's own links)
async function verify(P) {
  if (P.verifying) { P.verifyAgain = true; return; }
  const list = P.store.pending();
  if (!list.length) return;
  P.verifying = true;
  try {
    for (let i = 0; i < list.length; i += 500) {
      const part = list.slice(i, i + 500);
      const r = await hub.post("/api/paths", { items: part.map((path) => ({ path })) });
      if (r.error) throw new Error(r.error);
      const ans = {};
      part.forEach((p, j) => { const a = r.data?.items?.[j] || {}; ans[p] = a.open ? { open: a.open } : a.file ? { file: a.file } : "none"; });
      P.store.verdicts(ans);
      paint(P);
    }
  } catch { P.verifyAt = Date.now() + 10000; retry(P, 10100); }
  P.verifying = false;
  if (P.verifyAgain) { P.verifyAgain = false; verify(P); }
}

/* ---------- checks: gone from disk, the MD title, a video frame ---------- */
// two lanes: a video frame may take up to its timeout (a format the browser keeps silent on), and short reads (is it
// on disk, the MD title) must not wait behind it
const lanes = { io: { run: 0, max: 3, list: [] }, frame: { run: 0, max: 2, list: [] } };
function enqueue(job, lane = "io") { lanes[lane].list.push(job); pump(lanes[lane]); }
function pump(q) {
  while (q.run < q.max && q.list.length) {
    const job = q.list.shift();
    q.run++;
    job().catch(() => {}).finally(() => { q.run--; pump(q); });
  }
}

async function exists(f, bytes = 0) {   // null — gone; otherwise the first bytes (Range), when asked for
  const r = await fetch(fileUrl(f), { headers: { Range: `bytes=0-${Math.max(0, bytes - 1)}` } });
  if (r.status === 404 || r.status === 410) { r.body?.cancel(); return null; }
  if (!bytes || !r.ok || !r.body) { r.body?.cancel(); return ""; }
  const reader = r.body.getReader(), parts = [];
  let got = 0;
  while (got < bytes) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
  }
  reader.cancel().catch(() => {});
  const all = new Uint8Array(Math.min(got, bytes));
  let at = 0;
  for (const p of parts) { const n = Math.min(p.length, all.length - at); all.set(p.subarray(0, n), at); at += n; if (at >= all.length) break; }
  return new TextDecoder().decode(all);
}

// Sent and attached files are checked as soon as they are read (one byte each; an MD its first 4 KB for the title): a file
// gone from disk drops out of the list and the counts. A path from text is the hub's own word (/api/paths): not checked.
function precheck(P) {
  for (const f of P.store.files()) {
    if (f.src === "text" || P.checked.has(f.id)) continue;
    P.checked.add(f.id);
    enqueue(async () => {
      const head = await exists(f, f.kind === "md" ? 4096 : 0);
      if (head === null) P.missing.add(f.id);
      else if (f.kind === "md") { const m = /^#\s+(.+?)\s*#*\s*$/m.exec(head); if (m) P.titles.set(f.id, m[1].replace(/[*_`]/g, "")); }
      else return;
      paint(P);
      if (LB?.P === P) drawLb();
    });
  }
}

function checkBroken(P, f, mark) {   // a picture or video that did not load: gone from disk, or only its preview failed
  if (f.src === "text") { mark(); paint(P); return; }
  enqueue(async () => {
    const head = await exists(f);
    if (head === null) P.missing.add(f.id); else mark();
    paint(P);
    if (LB?.P === P) drawLb();
  });
}

function grabFrame(P, f) {
  if (P.frames.has(f.id) || P.frameFail.has(f.id) || P.checked.has("v" + f.id)) return;
  P.checked.add("v" + f.id);
  enqueue(() => new Promise((done) => {
    const v = document.createElement("video");
    v.muted = true; v.preload = "metadata"; v.playsInline = true;
    let over = false;
    const end = (ok) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      v.removeAttribute("src"); v.load();   // let the connection go
      if (!ok) { P.frameFail.add(f.id); checkBroken(P, f, () => {}); }
      paint(P);
      done();
    };
    const timer = setTimeout(() => end(false), 15000);
    v.addEventListener("loadedmetadata", () => {
      P.meta.set(f.id, { dur: v.duration, w: v.videoWidth, h: v.videoHeight });
      try { v.currentTime = Math.min(0.1, (v.duration || 1) / 2); } catch { end(false); }
    });
    v.addEventListener("seeked", () => {
      try {
        const W = 360, H = Math.round((W * v.videoHeight) / v.videoWidth) || W, c = document.createElement("canvas");
        c.width = W; c.height = H;
        c.getContext("2d").drawImage(v, 0, 0, W, H);
        P.frames.set(f.id, c.toDataURL("image/jpeg", 0.8));
        end(true);
      } catch { end(false); }
    });
    v.addEventListener("error", () => end(false));
    v.src = fileUrl(f);
  }), "frame");
}

/* ---------- the panel ---------- */
function nameHTML(f) {
  const n = nameParts(f);
  return `<span class="mp-nm"><span class="b">${esc(n.base)}</span><span class="e">${esc(n.ext)}</span></span>`;
}
const stem = (name) => name.replace(/\.[^.]+$/, "");
const extUp = (name) => (name.includes(".") ? name.split(".").pop().toUpperCase() : "");

function tile(P, f, now) {
  const fail = P.thumbFail.has(f.id), text = f.src === "text";
  const label = `${f.kind === "video" ? S.a_video : S.a_img} ${title(f)}, ${whenLabel(f.ts, now, LANG)}`;
  // a video from text comes from "Files", another address: its frame cannot be taken, the tile names it
  const thumb = f.kind === "img" ? mediaUrl(f, 360) : text ? null : P.frames.get(f.id);
  let inner, extra = "", attr = "";
  if (!thumb || fail) {
    // no picture to tell the files apart: the name, and below it the format (or why there is no preview)
    const ext = extUp(f.name);
    inner = `<span class="t-ph">${ic(fail ? "no-image" : ICON[f.kind])}<span class="t-nm">${esc(stem(f.name))}</span>${fail || ext ? `<small>${esc(fail ? S.no_preview : ext)}</small>` : ""}</span>`;
    if (f.kind === "video" && !text && !fail && !P.frameFail.has(f.id)) attr = ` data-vf="1"`;
  } else inner = `<img src="${esc(thumb)}" alt="" loading="lazy" decoding="async"><span class="t-cap">${esc(stem(f.name))}</span>`;
  const dur = P.meta.get(f.id)?.dur;
  if (f.kind === "video" && isFinite(dur)) extra += `<span class="t-dur">${fmtDur(dur)}</span>`;
  if (f.isNew) extra += `<span class="badge new t-new">${esc(S.new)}</span>`;
  return `<button class="tile${f.isNew ? " is-new" : ""}" type="button" data-act="lb" data-id="${esc(f.id)}"${attr} aria-label="${esc(label)}" title="${esc(title(f))}">${inner}${extra}</button>`;
}

function docRow(P, f, now) {
  const head = P.titles.get(f.id);
  const body = `<span class="r-th">${ic(ICON[f.kind])}</span><span class="r-tx">`
    + `${head ? `<span class="r-title">${esc(head)}</span>` : ""}${nameHTML(f)}</span>`
    + `${f.isNew ? `<span class="badge new">${esc(S.new)}</span>` : ""}<span class="r-go">${ic("shortcut")}</span>`;
  return `<a class="mp-row${f.isNew ? " is-new" : ""}" role="listitem" href="${esc(openUrl(f))}" target="_blank" rel="noopener" data-act="open-tab" data-id="${esc(f.id)}"`
    + ` title="${esc(f.source)}" aria-label="${esc(fill(S.row_aria, { t: title(f), w: whenLabel(f.ts, now, LANG) }))}">${body}</a>`;
}

function feedDay(P, d, now) {
  const media = d.items.filter((f) => f.kind === "img" || f.kind === "video");
  const docs = d.items.filter((f) => f.kind === "html" || f.kind === "md");
  return `<section class="dgrp" aria-label="${esc(d.label)}"><div class="mp-day">${esc(d.label)}</div>`
    + (media.length ? `<div class="grid3">${media.map((f) => tile(P, f, now)).join("")}</div>` : "")
    + (docs.length ? `<div class="mp-rows" role="list">${docs.map((f) => docRow(P, f, now)).join("")}</div>` : "")
    + `</section>`;
}

const SKEL = `<div class="mp-skel" aria-busy="true" aria-label="{l}"><div class="grid3">${'<span class="skel tile-sk"></span>'.repeat(6)}</div>`
  + `<div style="height:8px"></div>${'<div class="mp-row-sk"><span class="skel"></span><span><span class="skel"></span><span class="skel short"></span></span></div>'.repeat(3)}</div>`;

// what is going on with the older files: a running search (its count and Stop), its error (Retry), or the button
function olderHTML(P) {
  if (P.older) {
    const n = API === "history" ? `${plural(P.older.scanned, ...S.scanned)}, ${fill(S.found, { n: P.older.found })}` : fill(S.found, { n: P.older.found });
    return `<div class="note busy mp-finding" role="status"><span class="mp-spin" aria-hidden="true"></span><div class="tx"><b>${esc(P.building ? S.building : S.collect)}</b>`
      + `<p class="mp-progress">${esc(n)}</p></div><div class="acts"><button class="mp-b sm soft" type="button" data-act="stop">${esc(S.stop)}</button></div></div>`;
  }
  if (P.olderErr) return `<div class="note alert" role="alert">${ic("failed")}<div class="tx"><b>${esc(S.older_err)}</b></div>`
    + `<div class="acts"><button class="mp-b sm soft" type="button" data-act="older">${esc(S.retry)}</button></div></div>`;
  if (P.more) return `<div class="mp-older"><button class="mp-b sm soft" type="button" data-act="older">${esc(S.older)}</button><small>${esc(S.older_p)}</small></div>`;
  return "";
}

function panelHTML(P) {
  const files = allFiles(P), list = shownList(P), now = Date.now();
  const head = `<header class="mp-head"><h3>${esc(S.title)}</h3><span class="sp"></span>`
    + `<button class="mp-b sm icon" type="button" data-act="close" aria-label="${esc(S.close)}">${ic("close")}</button></header>`;
  const waiting = P.load === "idle" || P.load === "loading";
  let tools = "";
  if (!waiting && P.load !== "error" && files.length) {
    const c = counts(files), plus = P.more ? "+" : "";
    tools = `<div class="mp-tools"><div class="mp-chips" role="group" aria-label="${esc(S.chips)}">` + CHIPS.map((k) => (c[k]
      ? `<button class="mp-chip" type="button" data-act="chip" data-k="${k}" aria-pressed="${P.chip === k}">${esc(S[k])}<span class="n">${c[k]}${plus}</span></button>`
      : "")).join("") + `</div></div>`;
  }
  const notes = [];
  if (waiting && P.building) notes.push(`<div class="note busy" role="status"><span class="mp-spin" aria-hidden="true"></span><div class="tx"><b>${esc(S.building)}</b></div></div>`);
  if (P.offline) notes.push(`<div class="note busy">${ic("warning")}<div class="tx"><b>${esc(S.offline)}</b><p>${esc(S.offline_p)}</p></div></div>`);
  let main;
  if (waiting) main = fill(SKEL, { l: esc(S.loading) });
  else if (P.load === "error") main = `<div class="note alert" role="alert">${ic("failed")}<div class="tx"><b>${esc(S.error)}</b><p>${esc(S.error_p)}</p></div>`
    + `<div class="acts"><button class="mp-b sm soft" type="button" data-act="retry">${esc(S.retry)}</button></div></div>`;
  else if (!files.length && !P.more && !P.older && !P.olderErr) main = `<div class="mp-empty"><b>${esc(S.empty)}</b><p>${esc(S.empty_p)}</p></div>`;
  else {
    const rest = list.length > P.shown;
    main = (files.length ? "" : `<div class="mp-empty"><b>${esc(S.empty_more)}</b></div>`)
      + byDay(list.slice(0, P.shown), now, LANG).map((d) => feedDay(P, d, now)).join("")
      + (rest ? `<div class="mp-more" aria-live="polite"><span class="mp-spin" aria-hidden="true"></span>${esc(S.more)}</div>` : olderHTML(P));
  }
  let toast = "";
  const b = P.blocked && byId(P, P.blocked);
  if (b) toast = `<div class="toast note busy" role="status">${ic("warning")}<div class="tx"><b>${esc(S.blocked)}</b><p>${nameHTML(b)}</p></div>`
    + `<div class="acts"><a class="mp-b sm soft" href="${esc(openUrl(b))}" target="_blank" rel="noopener" data-act="toast-open">${esc(S.open)}</a>`
    + `<button class="mp-b sm icon" type="button" data-act="toast-x" aria-label="${esc(S.toast_x)}">${ic("close")}</button></div></div>`;
  const fresh = files.filter((f) => f.isNew).length;
  const pill = fresh ? `<div class="mp-pillbox"><button class="new-pill" type="button" data-act="to-top">${esc(plural(fresh, ...S.new_pill))}</button></div>` : "";
  return head + tools + `<div class="mp-body">${pill}${notes.length ? `<div class="mp-notes">${notes.join("")}</div>` : ""}${main}</div>` + toast;
}

function paint(P, force = false) {
  const root = P.root;
  if (!root || !OPEN || (!force && !root.isConnected)) return;
  const html = panelHTML(P);
  if (html === P.html && root.firstChild) return;
  const old = root.querySelector(".mp-body"), top = old ? old.scrollTop : 0;
  const a = document.activeElement, focus = a && root.contains(a) ? [a.dataset.act, a.dataset.id || a.dataset.k || ""] : null;
  let box = root.firstElementChild;
  if (!box || !box.classList.contains("mp")) {
    box = document.createElement("div");
    box.className = "mp";
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", S.title);
    root.replaceChildren(box);
  }
  box.innerHTML = html;
  P.html = html;
  const body = box.querySelector(".mp-body");
  if (body) body.scrollTop = P.toTop ? 0 : top;
  P.toTop = false;
  box.classList.toggle("scrolled", !!body && body.scrollTop > 120);
  if (focus) {
    // Find older turns into Stop and back: the focus goes with it
    const act = focus[0] === "older" || focus[0] === "stop" ? (P.older ? "stop" : "older") : focus[0];
    const key = focus[1] && CSS.escape(focus[1]);
    box.querySelector(key ? `[data-act="${act}"][data-id="${key}"],[data-act="${act}"][data-k="${key}"]` : `[data-act="${act}"]`)
      ?.focus({ preventScroll: true });
  }
  watch(P, box);
}

// lazy parts: the next 60 of what is loaded at the end of the list, a frame of a video in sight (no reading of the hub)
function watch(P, box) {
  P.io?.disconnect();
  const body = box.querySelector(".mp-body");
  if (!body) return;
  P.io = new IntersectionObserver((seen) => {
    for (const e of seen) {
      if (!e.isIntersecting) continue;
      const n = e.target;
      if (n.classList.contains("mp-more")) { P.shown += PAGE; queueMicrotask(() => paint(P)); }
      else if (n.dataset.vf) { const f = byId(P, n.dataset.id); if (f) grabFrame(P, f); }
      P.io.unobserve(n);
    }
  }, { root: body, rootMargin: "200px 0px" });
  for (const n of body.querySelectorAll(".mp-more, [data-vf]")) P.io.observe(n);
}

function onRootClick(P, e) {
  const t = e.target.closest("[data-act]");
  if (!t || !P.root.contains(t)) return;
  const a = t.dataset.act;
  if (a === "close") toggle(P.name, false);
  else if (a === "chip") { P.chip = t.dataset.k; P.shown = PAGE; P.toTop = true; paint(P); }
  else if (a === "retry") { P.load = "idle"; load(P); }
  else if (a === "older") older(P);
  else if (a === "stop") { if (P.older) { P.older.stop = true; } }
  else if (a === "lb") { e.preventDefault(); openLb(P, t.dataset.id); }
  else if (a === "open-tab") openTab(P, byId(P, t.dataset.id), e);
  else if (a === "toast-x" || a === "toast-open") { P.blocked = null; queueMicrotask(() => paint(P)); }
  else if (a === "to-top") {
    const body = P.root.querySelector(".mp-body");
    body?.scrollTo({ top: 0, behavior: reduced() ? "auto" : "smooth" });
  }
}

function openTab(P, f, e) {
  if (!f || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;   // the browser's own ways
  e.preventDefault();
  let w = null;
  try { w = window.open(openUrl(f), "_blank"); } catch { w = null; }
  if (w) { try { w.opener = null; } catch { /* another origin */ } P.blocked = null; } else P.blocked = f.id;
  paint(P);
}

function bind(P, root) {
  if (root.dataset.mpBound) return;
  root.dataset.mpBound = "1";
  root.addEventListener("click", (e) => onRootClick(st(root.dataset.mpSession), e));
  root.addEventListener("scroll", (e) => {
    if (!e.target.classList?.contains("mp-body")) return;
    root.firstElementChild?.classList.toggle("scrolled", e.target.scrollTop > 120);
  }, true);
  root.addEventListener("error", (e) => {   // a picture in a tile that did not load
    const img = e.target;
    if (img.tagName !== "IMG") return;
    const P2 = st(root.dataset.mpSession), n = img.closest("[data-id]"), f = n && byId(P2, n.dataset.id);
    if (f && !P2.thumbFail.has(f.id)) { P2.thumbFail.add(f.id); checkBroken(P2, f, () => {}); }
  }, true);
}

function pressed() {
  const on = panelOpen(CUR);
  for (const b of document.querySelectorAll(".slot-session-header .mp-btn")) b.setAttribute("aria-pressed", String(on));
  return on;
}

// An older core (before 1.44) redraws its panel only from close() then open(): ctx.open() does nothing while it counts
// the panel as open (it is "open" with no content too). The core 1.44+ has ctx.redraw() and ctx.isOpen() for this.
let TOGGLING = false;
function redrawSide(ctx) {
  if (!ctx) return;
  if (sideApi()) { if (ctx.isOpen()) ctx.redraw(); else ctx.open(); return; }
  TOGGLING = true;
  try { ctx.close?.(); ctx.open?.(); } finally { TOGGLING = false; }
}

function toggle(name, on = !panelOpen(name)) {
  OPEN = on;
  if (!narrow.matches) localStorage.setItem(KEY, on ? "1" : "0");
  const ctx = ctxs.get(name), P = st(name);
  if (on) redrawSide(ctx);
  else {
    P.store.seen();
    P.blocked = null;
    if (P.older) P.older.stop = true;
    if (LB) closeLb(false);
    if (P.root?.firstChild) { P.root.replaceChildren(); P.html = ""; }
    // other plugins' panels stay; ours is empty and the core hides an empty panel
    if (narrow.matches) ctx?.close?.();
    else if (sideApi()) ctx?.redraw?.();
    else redrawSide(ctx);
  }
  pressed();
  hub.redraw();
  if (!on) queueMicrotask(() => document.querySelector(".slot-session-header .mp-btn")?.focus({ preventScroll: true }));
}

/* ---------- the viewer: over the chat window, below the chat's header; the list and the panel stay as they are ---------- */
let lbHist = false;   // the viewer has its own step in the browser history: Back (a phone's too) closes it
function openLb(P, id) {
  LB = { P, id, err: null };
  if (!lbHist) { try { history.pushState({ mpLb: 1 }, ""); lbHist = true; } catch { /* a sandboxed page */ } }
  drawLb();
}

function closeLb(back = true, popped = false) {
  if (!LB) return;
  const { P, id } = LB;
  LB = null;
  document.getElementById("mp-lightbox")?.remove();
  lbObs?.disconnect();
  if (lbHist) { lbHist = false; if (!popped && history.state?.mpLb) history.back(); }
  if (back) P.root?.querySelector(`[data-act="lb"][data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}

function lbStep(d) {
  if (!LB) return;
  const seq = lbSeq(shownList(LB.P)), i = seq.findIndex((f) => f.id === LB.id), j = i + d;
  if (i >= 0 && j >= 0 && j < seq.length) { LB.id = seq[j].id; LB.err = null; drawLb(); }
}

// Where the viewer lies: the chat window the core names (ctx.area, 1.44+; the whole window on an older core), from
// below the chat's header (our own button marks it) so the header and its buttons stay free. A phone: the whole screen.
let lbObs = null;
function place(box) {
  if (narrow.matches) { box.style.cssText = ""; return; }
  // an older core does not name the chat window: up to our own panel's left edge, when it is on screen
  const own = LB?.P?.root?.getBoundingClientRect();
  const a = (sideApi() && ctxs.get(CUR)?.area?.())
    || { left: 0, top: 0, width: own && own.width && own.left > 0 ? own.left : innerWidth, height: innerHeight };
  const btn = document.querySelector(".slot-session-header .mp-btn")?.getBoundingClientRect();
  const top = Math.max(a.top, btn && btn.height ? Math.round(btn.bottom + 8) : a.top);
  const h = Math.max(160, a.top + a.height - top);
  box.style.cssText = `left:${a.left}px;top:${top}px;width:${a.width}px;height:${h}px`;
}

function lbMsg(icon, head, act = "") {
  return `<div class="lb-msg" role="alert">${ic(icon)}<b>${esc(head)}</b>${act}</div>`;
}

function drawLb() {
  if (!LB) return;
  const { P } = LB, seq = lbSeq(shownList(P)), i = seq.findIndex((f) => f.id === LB.id);
  const f = i >= 0 ? seq[i] : byId(P, LB.id);
  if (!f) return closeLb();
  const miss = P.missing.has(f.id), ext = (f.name.split(".").pop() || "").toLowerCase();
  const noplay = f.kind === "video" && LB.err === "video", url = mediaUrl(f);
  const open = `<a class="lb-act" href="${esc(openUrl(f))}" target="_blank" rel="noopener">${ic("shortcut")}${esc(S.lb_open)}</a>`;
  let media;
  if (miss) media = lbMsg("delete-file", S.lb_gone);
  else if (noplay) media = lbMsg("video", /^(mov|mkv)$/.test(ext) ? S.lb_format : S.lb_noplay, open);
  else if (f.kind === "img" && LB.err === "img") media = lbMsg("no-image", S.lb_img, `<button class="lb-act" type="button" data-act="lb-retry">${esc(S.retry)}</button>`);
  else if (f.kind === "video") media = `<video class="lb-media" src="${esc(url)}"${P.frames.get(f.id) ? ` poster="${esc(P.frames.get(f.id))}"` : ""} controls autoplay muted playsinline></video>`;
  else media = `<img class="lb-media" src="${esc(url)}${LB.retry ? `${url.includes("?") ? "&" : "?"}r=${LB.retry}` : ""}" alt="${esc(f.name)}">`;
  let box = document.getElementById("mp-lightbox");
  const fresh = !box;
  if (fresh) {
    box = document.createElement("div");
    box.id = "mp-lightbox";
    box.className = "mp-lb";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    document.body.append(box);
    box.addEventListener("click", (e) => {
      if (e.target === box) return closeLb();   // a tap on the dimmed area closes, as Esc
      const t = e.target.closest("[data-act]");
      if (!t) return;
      const a = t.dataset.act;
      if (a === "lb-close") closeLb();
      else if (a === "lb-prev") lbStep(-1);
      else if (a === "lb-next") lbStep(1);
      else if (a === "lb-retry") { LB.err = null; LB.retry = (LB.retry || 0) + 1; drawLb(); }
    });
    let x0 = null;
    box.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    box.addEventListener("touchend", (e) => {
      if (x0 != null) { const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 48) lbStep(dx < 0 ? 1 : -1); }
      x0 = null;
    });
    // the chat window changes size with our own panel: watch it, not the page's markup
    lbObs = new ResizeObserver(() => place(box));
    if (P.root) lbObs.observe(P.root);
  }
  box.setAttribute("aria-label", fill(S.lb, { n: f.name }));
  const first = i <= 0, last = i < 0 || i === seq.length - 1;
  box.innerHTML = media
    + `<button class="lb-btn lb-x" type="button" data-act="lb-close" aria-label="${esc(S.lb_close)}" title="${esc(S.lb_close)}">${ic("close")}</button>`
    + (miss ? "" : `<a class="lb-btn lb-tab" href="${esc(url)}" target="_blank" rel="noopener" data-act="lb-tab" aria-label="${esc(S.lb_tab)}" title="${esc(S.lb_tab)}">${ic("shortcut")}</a>`)
    + `<button class="lb-btn lb-prev" type="button" data-act="lb-prev" aria-label="${esc(S.lb_prev)}"${first ? " disabled" : ""}>${ic("chevron-down", "rot90")}</button>`
    + `<button class="lb-btn lb-next" type="button" data-act="lb-next" aria-label="${esc(S.lb_next)}"${last ? " disabled" : ""}>${ic("chevron-down", "rot-90")}</button>`
    + `<div class="lb-bar"><span class="lb-name">${esc(f.name)}</span>`
    + (i >= 0 ? `<span class="lb-n">${esc(fill(S.lb_of, { i: i + 1, n: seq.length }))}</span>` : "") + `</div>`;
  const el = box.querySelector(".lb-media");
  el?.addEventListener("error", () => {
    if (!LB || LB.id !== f.id) return;
    if (f.kind === "video") { LB.err = "video"; checkBroken(P, f, () => {}); drawLb(); }
    else checkBroken(P, f, () => { if (LB && LB.id === f.id) { LB.err = "img"; drawLb(); } });
  });
  place(box);
  if (fresh || !box.contains(document.activeElement)) box.querySelector(".lb-x").focus({ preventScroll: true });
}

function onKey(e) {
  if (LB) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLb(); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault(); e.stopPropagation();
      const rtl = document.documentElement.dir === "rtl";
      lbStep((e.key === "ArrowRight") !== rtl ? 1 : -1);
    } else if (e.key === "Tab") {   // the viewer keeps the focus while open
      const box = document.getElementById("mp-lightbox"), all = box ? [...box.querySelectorAll("button:not([disabled]), a[href], video[controls]")] : [];
      if (!all.length) return;
      const i = all.indexOf(document.activeElement), j = e.shiftKey ? (i <= 0 ? all.length - 1 : i - 1) : (i + 1) % all.length;
      e.preventDefault();
      all[j].focus();
    }
    return;
  }
  // a phone: Esc closes our panel when it is the one on screen (our own node, not the page's markup)
  if (e.key === "Escape" && OPEN && narrow.matches) {
    const P = CUR && states.get(CUR);
    if (P?.root?.isConnected && P.root.offsetParent && P.root.firstChild) { e.preventDefault(); toggle(CUR, false); }
  }
}

/* ---------- registration ---------- */
export default function register(h) {
  hub = h;
  LANG = String(hub.lang || "en").slice(0, 2) === "ru" ? "ru" : "en";
  S = STR[LANG];
  OPEN = !narrow.matches && localStorage.getItem(KEY) === "1";
  addEventListener("keydown", onKey, true);
  addEventListener("resize", () => { const b = document.getElementById("mp-lightbox"); if (b) place(b); });
  addEventListener("popstate", () => { if (LB && lbHist) { lbHist = false; closeLb(true, true); } });

  hub.addSlot("session.aside", {
    id: "media",
    title: () => S.title,
    opener: false,   // our header button opens the panel; the core (1.44+) adds no opener of its own for it
    render(root, snap, ctx) {
      const name = ctx?.session?.name;
      if (!name) return;
      ctxs.set(name, ctx);
      CUR = name;
      const P = st(name);
      P.root = root;
      root.dataset.mpSession = name;
      bind(P, root);
      const on = pressed();
      if (!OPEN) {
        if (root.firstChild) { root.replaceChildren(); P.html = ""; }
        if (LB?.P === P) closeLb(false);
        return;
      }
      if (!on) return;   // the core folded the panel (its divider): nothing is read until it is open again
      if (P.load === "idle") load(P); else live(P, snap);
      paint(P, true);
    },
  });

  hub.addSlot("session.header", {
    id: "media-button",
    render(root, snap, ctx) {
      const name = ctx?.session?.name;
      if (!name) return;
      let b = root.firstElementChild;
      if (!b) {
        b = document.createElement("button");
        b.type = "button";
        b.className = "mp-btn";
        b.innerHTML = `${ic("image")}<span class="mp-btn-l">${esc(S.btn)}</span>`;
        b.setAttribute("aria-label", S.btn);
        b.title = S.btn;
        b.addEventListener("click", () => toggle(root.dataset.mpSession));
        root.append(b);
      }
      root.dataset.mpSession = name;
      b.setAttribute("aria-pressed", String(panelOpen(name)));
    },
  });
}
