// Обновляет POSTS в index.html по постам канала, у которых в подписи есть
// #стих, #стихи, #рассказ, #проза, #заметка или #личное.
// Запуск: node update.js

const fs = require("fs");
const path = require("path");

const CHANNEL = "Olegadang47";
const TAGS = ["стих", "стихи", "рассказ", "проза", "заметка", "личное"];
const TAG_TO_KIND = {
  "стих": "стих",
  "стихи": "стих",
  "рассказ": "рассказ",
  "проза": "проза",
  "заметка": "заметка",
  "личное": "личное"
};
const FILE = path.join(__dirname, "index.html");

async function fetchPage(before) {
  const url = `https://t.me/s/${CHANNEL}` + (before ? `?before=${before}` : "");
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

function decode(s) {
  return s
    .replace(/<br\s*\/?>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n))
    .trim();
}

function parsePosts(html) {
  const parts = html.split(/(?=<div class="tgme_widget_message_wrap)/);
  const out = [];
  for (const p of parts) {
    const id = (p.match(/data-post="[^/]+\/(\d+)"/) || [])[1];
    if (!id) continue;
    const tm = p.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const text = tm ? decode(tm[1]) : "";
    const dt = (p.match(/<time datetime="([^"]+)"/) || [])[1] || "";
    const doc = decode((p.match(/(?:document_title|document_name)[^>]*>([^<]*)</) || [])[1] || "");
    out.push({ id: +id, text, date: dt, doc });
  }
  return out;
}

function detectKind(post, all) {
  const found = [];
  for (const m of post.text.matchAll(/#([\p{L}\d_]+)/gu)) {
    const tag = m[1].toLowerCase();
    if (TAGS.includes(tag)) found.push(TAG_TO_KIND[tag]);
    else if (tag.startsWith("стих")) found.push("стих");
  }
  // подпись-заглушка «#стих» на файле — берём первое слово из имени файла
  if (found.length === 0 && post.doc && /^\s*#стих\w*\s*$/i.test(post.text)) {
    const first = post.doc.replace(/\.(docx?|pdf|txt|rtf)$/i, "").trim().split(/\s+/)[0].toLowerCase();
    if (TAGS.includes(first)) return TAG_TO_KIND[first];
  }
  if (found.length) return found.length > 1 && found.includes("рассказ") ? "рассказ" : found[0];
  return null;
}

function cleanText(post) {
  let t = post.text
    .split("\n")
    .filter((line) => !/^\s*#[\p{L}\d_]+(\s+#[\p{L}\d_]+)*\s*$/u.test(line))
    .join("\n")
    .trim();
  t = t.replace(/\s*#([\p{L}\d_]+)/gu, (m, tag) => (TAGS.includes(tag.toLowerCase()) || tag.toLowerCase().startsWith("стих") ? "" : m));
  t = t.trim();
  if (!t && post.doc) t = post.doc;
  if (!t) t = "Смотри в Telegram.";
  // сокращаем длинные описания до 4 строк
  const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length > 4) t = lines.slice(0, 4).join("\n");
  if (post.doc) t = t.replace(/\.(docx?|pdf|txt|rtf)$/i, "");
  return t;
}

(async () => {
  const seen = new Map();
  let before = "";
  for (let i = 0; i < 40; i++) {
    const html = await fetchPage(before);
    const posts = parsePosts(html);
    if (!posts.length) break;
    let min = Infinity;
    for (const p of posts) {
      min = Math.min(min, p.id);
      const prev = seen.get(p.id);
      if (!prev || (p.text && p.text.length >= prev.text.length)) seen.set(p.id, p);
    }
    if (min === before || min === Infinity) break;
    before = min;
  }

  const all = [...seen.values()].sort((a, b) => a.id - b.id);
  const picked = [];
  for (const p of all) {
    const kind = detectKind(p, all);
    if (!kind) continue;
    picked.push({ kind, text: cleanText(p), date: p.date, id: p.id });
  }
  // рассказы в канале помечены не везде — подтягиваем известные из списка
  const EXTRA_RASSKAZY = [143, 188];
  for (const id of EXTRA_RASSKAZY) {
    if (picked.some((x) => x.id === id)) continue;
    const p = all.find((x) => x.id === id);
    if (!p) continue;
    picked.push({ kind: "рассказ", text: cleanText(p), date: p.date, id: p.id });
  }
  picked.sort((a, b) => a.id - b.id);

  const src = fs.readFileSync(FILE, "utf8");
  const start = src.indexOf("const POSTS = [");
  const end = src.indexOf("];", start);
  if (start < 0 || end < 0) throw new Error("POSTS block not found in index.html");

  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
  const body = picked
    .map(
      (p) =>
        `  {\n    tag: "${p.kind}",\n    text: "${esc(p.text)}",\n    date: "${p.date}",\n    url: CHANNEL_URL + "/${p.id}"\n  }`
    )
    .join(",\n");
  const block = "const POSTS = [\n" + body + "\n];";

  const next = src.slice(0, start) + block + src.slice(end + 2);
  if (next === src) {
    console.log("Нет изменений. Постов на сайте:", picked.length);
    return;
  }
  fs.writeFileSync(FILE, next);
  console.log("Обновлено. Постов на сайте:", picked.length, "| диапазон ID:", picked[0]?.id, "..", picked[picked.length - 1]?.id);
})();
