// The panel's data model: what counts as a chat file, how one chat becomes one list. node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { kindOf, noPlay, textPaths, Store, byDay, plural, dayLabel, whenLabel, nameParts, fmtDur, counts, lbSeq, keyOf, hiddenName, FILE_EXTS } from "../web/model.js";

const NOW = new Date(2026, 11, 2, 9, 40).getTime();   // 2 Dec 2026 09:40 local
const at = (d, h = 10, m = 0) => new Date(2026, 11, d, h, m).getTime() / 1000;

test("kind by extension, case-insensitive; svg and pdf are not chat media", () => {
  assert.equal(kindOf("a.PNG"), "img");
  assert.equal(kindOf("shot.webp"), "img");
  assert.equal(kindOf("clip.mp4"), "video");
  assert.equal(kindOf("basic.mov"), "video");
  assert.equal(kindOf("index.htm"), "html");
  assert.equal(kindOf("notes.md"), "md");
  assert.equal(kindOf("logo.svg"), null);
  assert.equal(kindOf("doc.pdf"), null);
  assert.equal(kindOf("README"), null);
});

test(".mov and .mkv do not play in the browser", () => {
  assert.equal(noPlay("a.mov"), true);
  assert.equal(noPlay("a.MKV"), true);
  assert.equal(noPlay("a.mp4"), false);
});

test("absolute paths in text: Windows, POSIX, in backticks with spaces; relative ones and other types are skipped", () => {
  const t = "Готово: C:\\Users\\me\\design\\shots\\a-1440.png и D:/Hub/work/x/out/clip.mp4, "
    + "отчёт `/Users/me/My Projects/report.md`, сырой ~/tmp/b.html. "
    + "Не путь: hub-sync/x.md, data.json, https://example.com/a.png, C:\\x\\y.pdf";
  assert.deepEqual(textPaths(t), [
    "C:\\Users\\me\\design\\shots\\a-1440.png",
    "D:/Hub/work/x/out/clip.mp4",
    "/Users/me/My Projects/report.md",
    "~/tmp/b.html",
  ]);
});

test("a path at the end of a sentence or in a markdown link loses the punctuation", () => {
  assert.deepEqual(textPaths("Смотри [кадр](C:\\a\\b.png). И `D:\\x\\y z\\c.md`."), ["C:\\a\\b.png", "D:\\x\\y z\\c.md"]);
  assert.deepEqual(textPaths("файл /tmp/a/b.jpg."), ["/tmp/a/b.jpg"]);
});

const sent = (seq, ts, source, extra = {}) => ({
  seq, ts, kind: "file", path: `C:\\state\\attachments\\h${seq}\\${source.split(/[\\/]/).pop()}`,
  name: source.split(/[\\/]/).pop(), source, image: /\.(png|jpe?g|webp|gif)$/i.test(source), video: /\.(mp4|webm|mov)$/i.test(source), ...extra,
});

test("three sources: a sent file, an owner attachment, a path in text (shown only once /api/paths confirmed it)", () => {
  const s = new Store();
  s.add([
    sent(10, at(1), "C:\\d\\principles-1a\\index.html"),
    { seq: 11, ts: at(1, 11), kind: "in", text: "[Image #1] вот", attachments: [{ path: "C:\\state\\attachments\\q\\image.png", name: "image.png", mime: "image/png", size: 5 }] },
    { seq: 12, ts: at(2, 9), kind: "out", text: "Ролик: D:\\work\\out\\ltx.mp4, пример C:\\nope\\fake.png" },
    { seq: 13, ts: at(2, 9, 5), kind: "tool", text: "C:\\tool\\step.png" },
  ]);
  assert.deepEqual(s.pending(), ["D:\\work\\out\\ltx.mp4", "C:\\nope\\fake.png"]);
  let list = s.files();
  assert.deepEqual(list.map((f) => [f.src, f.kind, f.name]), [["owner", "img", "image.png"], ["sent", "html", "index.html"]]);
  s.verdicts({ "D:\\work\\out\\ltx.mp4": "open", "C:\\nope\\fake.png": "none" });
  assert.deepEqual(s.pending(), []);
  list = s.files();
  assert.deepEqual(list.map((f) => [f.src, f.kind, f.name]), [["text", "video", "ltx.mp4"], ["owner", "img", "image.png"], ["sent", "html", "index.html"]]);
  const html = list[2];
  assert.equal(html.dir, "principles-1a");
  assert.equal(html.source, "C:\\d\\principles-1a\\index.html");
  assert.match(html.path, /attachments/);
});

test("no duplicates: rows that come twice (history page + live tail) and one file sent again count once, newest wins", () => {
  const s = new Store();
  const a = sent(20, at(1), "C:\\d\\a.png"), b = sent(30, at(2), "C:\\d\\a.png");
  s.add([a]);
  s.add([a, b]);
  s.add([b]);
  const list = s.files();
  assert.equal(list.length, 1);
  assert.equal(list[0].seq, 30);
});

test("a path named in text after the file was sent stays the sent file (it opens in the viewer)", () => {
  const s = new Store();
  s.add([sent(40, at(1), "C:\\d\\a.png"), { seq: 41, ts: at(2), kind: "out", text: "см. c:/d/a.png" }]);
  s.verdicts({ "c:/d/a.png": "open" });
  const list = s.files();
  assert.equal(list.length, 1);
  assert.equal(list[0].src, "sent");
  assert.equal(keyOf("C:\\D\\A.png"), keyOf("c:/d/a.png"));
});

test("new files after the first full load are marked new; history pages are not", () => {
  const s = new Store();
  s.add([sent(50, at(1), "C:\\d\\old.png")]);
  s.loaded();
  s.add([sent(60, at(2), "C:\\d\\new.png")], { live: true });
  const list = s.files();
  assert.deepEqual(list.filter((f) => f.isNew).map((f) => f.name), ["new.png"]);
  s.seen();
  assert.equal(s.files().some((f) => f.isNew), false);
});

test("lightbox goes through images and videos that were sent or attached, in feed order, honouring the filter", () => {
  const s = new Store();
  s.add([
    sent(1, at(1), "C:\\d\\a.png"), sent(2, at(1, 11), "C:\\d\\v.mp4"), sent(3, at(1, 12), "C:\\d\\r.md"),
    { seq: 4, ts: at(1, 13), kind: "out", text: "C:\\d\\t.mp4" },
  ]);
  s.verdicts({ "C:\\d\\t.mp4": "open" });
  const all = s.files();
  // a picture or video named in the text opens in the same viewer and is counted with the rest (k of N)
  assert.deepEqual(lbSeq(all).map((f) => f.name), ["t.mp4", "v.mp4", "a.png"]);
  assert.deepEqual(lbSeq(all.filter((f) => f.kind === "video")).map((f) => f.name), ["t.mp4", "v.mp4"]);
});

test("AGENTS.md and CLAUDE.md are not chat files: sent, attached or named in text, in any folder and letter case", () => {
  const s = new Store();
  s.add([
    sent(1, at(1), "C:\\d\\AGENTS.md"), sent(2, at(1), "/Users/me/x/CLAUDE.md"), sent(3, at(1), "C:\\d\\notes.md"),
    { seq: 4, ts: at(1), kind: "in", text: "", attachments: [{ path: "C:\\a\\claude.md", name: "claude.md", mime: "text/markdown" }] },
    { seq: 5, ts: at(1), kind: "out", text: "см. C:\\w\\agents.MD и D:\\w\\Agents.md" },
  ]);
  assert.deepEqual(s.pending(), []);
  assert.deepEqual(s.files().map((f) => f.name), ["notes.md"]);
  assert.equal(hiddenName("C:\\x\\CLAUDE.local.md"), false);
});

test("the extensions the panel asks the hub for are all of its kinds", () => {
  assert.ok(FILE_EXTS.includes("png") && FILE_EXTS.includes("mov") && FILE_EXTS.includes("htm") && FILE_EXTS.includes("markdown"));
  assert.ok(FILE_EXTS.every((e) => /^[a-z0-9]{1,8}$/.test(e)));
});

test("the panel leaves the core's markup alone: no .side-toggle, no #app > .side, no main", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../web/main.js", import.meta.url), "utf8");
  for (const bad of ["side-toggle", "#app > .side", "#app > main", 'querySelector("main")', "querySelector('main')"]) {
    assert.equal(src.includes(bad), false, `main.js reads or touches ${bad}`);
  }
});

test("on opening the panel reads one part; older parts only on a press (no loop over the history at load)", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../web/main.js", import.meta.url), "utf8");
  const load = /async function load\(P\) \{([\s\S]*?)\n\}/.exec(src)[1];
  assert.equal(/\b(while|for)\s*\(/.test(load), false, "load() loops");
  assert.equal((load.match(/await part\(/g) || []).length, 1);
  assert.match(src, /a === "older"\) older\(P\)/);
  assert.equal((src.match(/(?<!function )\bolder\(P\)/g) || []).length, 1,"older() is called from somewhere but the button");
});

test("counts per type for the filter; a type with no files is absent", () => {
  const s = new Store();
  s.add([sent(1, at(1), "C:\\d\\a.png"), sent(2, at(1), "C:\\d\\b.png"), sent(3, at(1), "C:\\d\\r.md")]);
  assert.deepEqual(counts(s.files()), { all: 3, img: 2, md: 1 });
});

test("days: today, yesterday, a date; a date of another year has the year; newest first; inside a day newest first", () => {
  const list = [{ ts: at(2, 9) }, { ts: at(2, 8) }, { ts: at(1, 20) }, { ts: at(30 - 31 + 1, 10) }];
  const days = byDay(list, NOW, "ru");
  assert.deepEqual(days.map((d) => [d.label, d.items.length]), [["Сегодня", 2], ["Вчера", 1], ["30 ноября", 1]]);
  assert.equal(dayLabel(new Date(2025, 11, 30).getTime() / 1000, NOW, "ru"), "30 декабря 2025");
  assert.equal(whenLabel(at(2, 9, 34), NOW, "ru"), "сегодня, 09:34");
  assert.equal(whenLabel(at(1, 9, 30), NOW, "ru"), "вчера, 09:30");
  assert.equal(dayLabel(at(2), NOW, "en"), "Today");
});

test("names: index.html shows its folder, other html folder/name; md without .md; long base keeps the extension apart", () => {
  assert.deepEqual(nameParts({ kind: "html", name: "index.html", dir: "principles-1a" }), { base: "principles-1a", ext: "" });
  assert.deepEqual(nameParts({ kind: "html", name: "report.html", dir: "out" }), { base: "out", ext: "/report.html" });
  assert.deepEqual(nameParts({ kind: "md", name: "flows.md" }), { base: "flows", ext: "" });
  assert.deepEqual(nameParts({ kind: "img", name: "very-long.name.png" }), { base: "very-long.name", ext: ".png" });
});

test("plural and duration", () => {
  assert.equal(plural(1, "новый файл", "новых файла", "новых файлов"), "1 новый файл");
  assert.equal(plural(3, "новый файл", "новых файла", "новых файлов"), "3 новых файла");
  assert.equal(plural(11, "новый файл", "новых файла", "новых файлов"), "11 новых файлов");
  assert.equal(plural(22, "новый файл", "новых файла", "новых файлов"), "22 новых файла");
  assert.equal(fmtDur(54.4), "0:54");
  assert.equal(fmtDur(125), "2:05");
});

test("a journal of thousands of rows stays fast and exact", () => {
  const s = new Store(), rows = [];
  for (let i = 0; i < 20000; i++) rows.push(i % 10 === 0 ? sent(i, at(1) + i, `C:\\d\\f${i}.png`) : { seq: i, ts: at(1) + i, kind: "out", text: "просто текст" });
  const t0 = Date.now();
  for (let p = 0; p < rows.length; p += 500) s.add(rows.slice(p, p + 500));
  assert.equal(s.files().length, 2000);
  assert.ok(Date.now() - t0 < 1500, `slow: ${Date.now() - t0} ms`);
});
