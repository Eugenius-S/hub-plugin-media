// Media panel data model: chat history rows -> one list of the chat's files. No DOM here.

const EXT = {
  img: ["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"],
  video: ["mp4", "webm", "mov", "mkv", "m4v", "ogv"],
  html: ["html", "htm"],
  md: ["md", "markdown"],
};
const KIND_OF = {};
for (const [k, list] of Object.entries(EXT)) for (const e of list) KIND_OF[e] = k;
export const KINDS = ["img", "video", "html", "md"];
// What the panel asks the hub's files API for (?ext=…): every extension of its kinds.
export const FILE_EXTS = Object.values(EXT).flat();
// Agent instruction files are not the chat's work: not shown, not counted.
export const hiddenName = (p) => /^(agents|claude)\.md$/i.test(String(p || "").split(/[\\/]/).pop());

const extOf = (name) => { const m = /\.([A-Za-z0-9]+)$/.exec(name || ""); return m ? m[1].toLowerCase() : ""; };
export const baseName = (p) => String(p || "").split(/[\\/]/).pop();
export const dirName = (p) => { const a = String(p || "").split(/[\\/]/); return a.length > 1 ? a[a.length - 2] : ""; };
export const kindOf = (name) => KIND_OF[extOf(name)] || null;
export const noPlay = (name) => /^(mov|mkv)$/.test(extOf(name));
// One file, however it was written: slashes and letter case do not matter (Windows, macOS default).
export const keyOf = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();

function kindOfAttachment(a) {
  const k = kindOf(a.name || a.path);
  if (k) return k;
  const m = String(a.mime || "");
  if (/^image\/(png|jpe?g|webp|gif|avif|bmp)/.test(m)) return "img";
  if (m.startsWith("video/")) return "video";
  if (m === "text/html") return "html";
  if (m === "text/markdown") return "md";
  return null;
}

// Absolute paths to media in a message: C:\…, D:/…, /…, ~/…, also with spaces inside `backticks`.
const EXTS = Object.values(EXT).flat().sort((a, b) => b.length - a.length).join("|");
const PATH_RE = new RegExp(String.raw`(?<![\w:/\\.~-])(?:[A-Za-z]:[\\/]|~?/)[^\s\x60'"<>|*?]+?\.(?:${EXTS})(?![\w])`, "gi");
const WHOLE_RE = new RegExp(String.raw`^(?:[A-Za-z]:[\\/]|~?/)[^\x60'"<>|*?\n]+\.(?:${EXTS})$`, "i");

export function textPaths(text) {
  const s = String(text || ""), hits = [];
  // backticks first: a path there may hold spaces; then the rest with the backtick spans masked out
  const masked = s.replace(/`([^`\n]+)`/g, (all, inner, at) => {
    const p = inner.trim();
    if (WHOLE_RE.test(p)) hits.push([at, p]);
    return " ".repeat(all.length);
  });
  for (const m of masked.matchAll(PATH_RE)) hits.push([m.index, m[0]]);
  hits.sort((a, b) => a[0] - b[0]);
  const seen = new Set(), out = [];
  for (const [, p] of hits) { const k = keyOf(p); if (!seen.has(k)) { seen.add(k); out.push(p); } }
  return out;
}

const RANK = { sent: 2, owner: 2, text: 1 };

export class Store {
  constructor() {
    this.rows = new Set();          // seq already read
    this.byKey = new Map();         // key -> file
    this.mentions = new Map();      // key -> {path, ts, seq, live} paths from text, waiting for or past a verdict
    this.verdict = new Map();       // key -> "open" | "file" | "none" (from /api/paths)
    this.base = false;              // the first full load is over
    this.cache = null;
    this.maxSeq = 0; this.minSeq = Infinity;
  }

  add(rows, { live = false } = {}) {
    const fresh = live && this.base;
    for (const r of rows || []) {
      if (r == null || typeof r.seq !== "number" || this.rows.has(r.seq)) continue;
      this.rows.add(r.seq);
      if (r.seq > this.maxSeq) this.maxSeq = r.seq;
      if (r.seq < this.minSeq) this.minSeq = r.seq;
      if (r.kind === "file") {
        const name = r.name || baseName(r.source || r.path), kind = kindOf(name) || kindOf(r.path);
        if (!kind || hiddenName(name)) continue;
        const origin = r.source || r.path;
        this.put({ id: `s${r.seq}`, seq: r.seq, ts: r.ts, src: "sent", kind, name, dir: dirName(origin), path: r.path, source: origin, caption: r.caption || "", noplay: kind === "video" && noPlay(name), isNew: fresh });
      } else if (r.kind === "in" || r.kind === "out") {
        (r.attachments || []).forEach((a, i) => {
          const kind = kindOfAttachment(a);
          const name = a.name || baseName(a.path);
          if (!kind || !a.path || hiddenName(name) || hiddenName(a.path)) return;
          this.put({ id: `o${r.seq}.${i}`, seq: r.seq + i / 100, ts: r.ts, src: "owner", kind, name, dir: dirName(a.path), path: a.path, source: a.path, size: a.size, noplay: kind === "video" && noPlay(name), isNew: fresh });
        });
        for (const p of textPaths(r.text)) {
          if (hiddenName(p)) continue;
          const k = keyOf(p), was = this.mentions.get(k);
          if (!was || was.seq < r.seq) this.mentions.set(k, { path: p, ts: r.ts, seq: r.seq, live: fresh || (was ? was.live : false) });
        }
      }
    }
    this.cache = null;
  }

  put(f) {
    const k = keyOf(f.source), was = this.byKey.get(k);
    if (!was || RANK[f.src] > RANK[was.src] || (RANK[f.src] === RANK[was.src] && f.seq > was.seq)) {
      if (was && was.isNew) f.isNew = true;
      this.byKey.set(k, f);
    }
  }

  // Paths from text that still need /api/paths: not answered yet and not already a sent file.
  pending() {
    const out = [];
    for (const [k, m] of this.mentions) if (!this.verdict.has(k) && !this.byKey.has(k)) out.push(m.path);
    return out;
  }

  // answers: {path: "open" | "file" | "none"}; "none" = the hub would not open it, it is not shown.
  verdicts(answers) {
    for (const [p, v] of Object.entries(answers || {})) this.verdict.set(keyOf(p), v || "none");
    this.cache = null;
  }

  loaded() { this.base = true; }
  seen() { for (const f of this.byKey.values()) f.isNew = false; for (const m of this.mentions.values()) m.live = false; this.cache = null; }

  files() {
    if (this.cache) return this.cache;
    const list = [...this.byKey.values()];
    for (const [k, m] of this.mentions) {
      const v = this.verdict.get(k);
      if (!v || v === "none" || this.byKey.has(k)) continue;
      const name = baseName(m.path), kind = kindOf(name);
      list.push({ id: `t${k}`, seq: m.seq, ts: m.ts, src: "text", kind, name, dir: dirName(m.path), path: m.path, source: m.path, via: v, noplay: kind === "video" && noPlay(name), isNew: m.live });
    }
    list.sort((a, b) => b.ts - a.ts || b.seq - a.seq);
    return (this.cache = list);
  }
}

// What the viewer steps through: every picture and video of the list (sent, attached or named in text), in feed order.
export const lbSeq = (list) => list.filter((f) => f.kind === "img" || f.kind === "video");

export function counts(list) {
  const c = { all: list.length };
  for (const f of list) c[f.kind] = (c[f.kind] || 0) + 1;
  if (!list.length) delete c.all;
  return c;
}

/* ---------- words ---------- */
const MON = {
  ru: ["янв.", "февр.", "марта", "апр.", "мая", "июня", "июля", "авг.", "сент.", "окт.", "нояб.", "дек."],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};
const MON_FULL = {
  ru: ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};
const L = (lang) => (lang === "ru" ? "ru" : "en");
const dayStart = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const dayDiff = (ts, now) => Math.round((dayStart(now) - dayStart(ts * 1000)) / 864e5);
const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

export function dayLabel(ts, now, lang) {
  const l = L(lang), d = dayDiff(ts, now), dt = new Date(ts * 1000);
  if (d === 0) return l === "ru" ? "Сегодня" : "Today";
  if (d === 1) return l === "ru" ? "Вчера" : "Yesterday";
  const year = dt.getFullYear() !== new Date(now).getFullYear() ? dt.getFullYear() : "";
  return l === "ru" ? `${dt.getDate()} ${MON_FULL.ru[dt.getMonth()]}${year ? " " + year : ""}`
    : `${MON_FULL.en[dt.getMonth()]} ${dt.getDate()}${year ? ", " + year : ""}`;
}

export function whenLabel(ts, now, lang) {
  const l = L(lang), d = dayDiff(ts, now), dt = new Date(ts * 1000), t = hhmm(dt);
  if (d === 0) return l === "ru" ? `сегодня, ${t}` : `today, ${t}`;
  if (d === 1) return l === "ru" ? `вчера, ${t}` : `yesterday, ${t}`;
  return l === "ru" ? `${dt.getDate()} ${MON.ru[dt.getMonth()]}, ${t}` : `${MON.en[dt.getMonth()]} ${dt.getDate()}, ${t}`;
}

export function byDay(list, now, lang) {
  const days = [], at = new Map();
  for (const f of [...list].sort((a, b) => b.ts - a.ts)) {
    const k = dayStart(f.ts * 1000);
    let d = at.get(k);
    if (!d) { d = { key: k, label: dayLabel(f.ts, now, lang), items: [] }; at.set(k, d); days.push(d); }
    d.items.push(f);
  }
  return days;
}

export function plural(n, one, few, many) {
  const a = n % 10, b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many}`;
}

export function fmtDur(s) { s = Math.round(s || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }

// The visible name: the html folder (plus /name if it is not index.html), md without .md, the extension kept apart.
export function nameParts(f) {
  if (f.kind === "html" && f.dir) return /^index\.html?$/i.test(f.name) ? { base: f.dir, ext: "" } : { base: f.dir, ext: "/" + f.name };
  if (f.kind === "md") return { base: f.name.replace(/\.(md|markdown)$/i, ""), ext: "" };
  const i = f.name.lastIndexOf(".");
  return i > 0 ? { base: f.name.slice(0, i), ext: f.name.slice(i) } : { base: f.name, ext: "" };
}

export const title = (f) => (f.kind === "html" && f.dir ? `${f.dir}/${f.name}` : f.name);
