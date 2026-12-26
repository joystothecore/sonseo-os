// What the memo board draws: titles, markdown, links between memos and where they sit.
import { bare, holdsPicture, show, split } from "./memo-media.js";
import { esc } from "./now-model.js";

export const SIZE = 142;
export const COLORS = 4;
const GAP = 18;
const TITLE_CUT = 24;

const EVENT = /^\[([^[\]]+)\]\s+/;
const LINK = /\[\[([^[\]]+)\]\]/g;
// #태그 stands on its own and has a letter in it, so "#1" and the end of a web address are not tags.
const TAG = "(?<![^\\s(>*])#((?=[\\p{N}_-]*\\p{L})[\\p{L}\\p{N}_-]+)";
const TAGS = new RegExp(TAG, "gu");
const LINK_OR_TAG = new RegExp(`${LINK.source}|${TAG}`, "gu");
const flat = (t) => t.normalize("NFC").toLowerCase();
export const tagsOf = (m) => new Set([...flat(m.content || "").matchAll(TAGS)].map((x) => x[1]));

// A syllable half typed on a Korean keyboard ("텟" on the way to "테스") still finds its tag,
// so words are compared by the letters that were pressed.
const L = [..."ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"];
const V = "ㅏ ㅐ ㅑ ㅒ ㅓ ㅔ ㅕ ㅖ ㅗ ㅗㅏ ㅗㅐ ㅗㅣ ㅛ ㅜ ㅜㅓ ㅜㅔ ㅜㅣ ㅠ ㅡ ㅡㅣ ㅣ".split(" ");
const T = " ㄱ ㄲ ㄱㅅ ㄴ ㄴㅈ ㄴㅎ ㄷ ㄹ ㄹㄱ ㄹㅁ ㄹㅂ ㄹㅅ ㄹㅌ ㄹㅍ ㄹㅎ ㅁ ㅂ ㅂㅅ ㅅ ㅆ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ".split(" ");
const PAIRS = { ㄳ: "ㄱㅅ", ㄵ: "ㄴㅈ", ㄶ: "ㄴㅎ", ㄺ: "ㄹㄱ", ㄻ: "ㄹㅁ", ㄼ: "ㄹㅂ", ㄽ: "ㄹㅅ", ㄾ: "ㄹㅌ", ㄿ: "ㄹㅍ", ㅀ: "ㄹㅎ", ㅄ: "ㅂㅅ" };
export const keys = (t) =>
  flat(t).replace(/[가-힣ㄱ-ㅎ]/g, (c) => {
    const n = c.charCodeAt(0) - 0xac00;
    return n < 0 ? PAIRS[c] || c : L[Math.floor(n / 588)] + V[Math.floor((n % 588) / 28)] + T[n % 28];
  });

// The tag being written right before the caret: where its # is, and what follows so far.
const OPEN_TAG = /(?<![^\s(>*])#([\p{L}\p{N}_-]*)$/u;
export function tagAt(text, caret) {
  const m = text.slice(0, caret).match(OPEN_TAG);
  return m && { start: m.index, word: m[1] };
}
// Tags already in use that begin like `word`, the most used first.
export function tagsLike(memos, word) {
  const all = new Map();
  for (const m of memos) {
    const mine = new Map([...(m.content || "").normalize("NFC").matchAll(TAGS)].map((x) => [flat(x[1]), x[1]]));
    for (const [key, name] of mine) all.set(key, { name: all.get(key)?.name ?? name, n: (all.get(key)?.n || 0) + 1 });
  }
  const start = keys(word);
  return [...all]
    .filter(([key]) => key !== flat(word) && keys(key).startsWith(start))
    .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0], "ko"))
    .map(([, t]) => t.name);
}
const plain = (line) => bare(line).replace(/^\s*(?:#{1,6}\s+|[-*]\s+\[[ xX]\]\s*|[-*>]\s+|\d+\.\s+)/, "").replace(/\*\*|`/g, "").replace(LINK, "$1").trim();
const cleanTitle = (t) => t.replace(/[\s[\]]+/g, " ").trim();

// A memo without a title of its own shows its first line, or the event it was written on.
// `rest` is what is left to read below the title.
export function face(m) {
  const content = m.content || "";
  if (m.title) return { t: m.title, rest: content, from: 0 };
  const event = content.match(EVENT);
  if (event) return { t: event[1], rest: content.slice(event[0].length), from: 0 };
  const lines = content.split("\n");
  const some = lines.findIndex((l) => plain(l));
  if (some < 0) return { t: holdsPicture(content) ? "사진" : "새 메모", rest: content, from: 0 };
  // A line of tags is a title only when there is nothing else.
  // So is one that only holds a link or a file.
  const said = lines.findIndex((l) => plain(split(l).words.replace(TAGS, "")));
  const at = said < 0 ? some : said;
  const own = split(lines[at]);
  const first = cleanTitle(plain(own.words) || own.items.find((i) => i.kind !== "pic")?.name || "");
  if (first.length > TITLE_CUT) return { t: first.slice(0, TITLE_CUT).trim() + "…", rest: content, from: 0 };
  // A box in the first line stays, so it can still be ticked, and so does a line that shows something.
  const box = /^\s*[-*]\s+\[[ xX]\]/.test(lines[at]) || own.items.length > 0;
  let from = box || at !== some ? 0 : at + 1;
  // Empty lines right below the title would only leave a gap.
  if (from) while (from < lines.length - 1 && !lines[from].trim()) from++;
  return { t: first, rest: lines.slice(from).join("\n"), from };
}
export const titleOf = (m) => face(m).t;

// A memo split for writing: the title and the text below it. `head` holds the lines the title was
// read from when it has no title of its own, so the first line is not written twice on the screen.
export function parts(m) {
  const { t, from } = face(m);
  const lines = (m.content || "").split("\n");
  const own = !!m.title;
  if (!own && from) return { title: t, head: lines.slice(0, from).join("\n"), body: lines.slice(from).join("\n") };
  return { title: !own && !(m.content || "").trim() ? "" : t, head: null, body: m.content || "" };
}
// Puts it together again. `title` is there only when the memo needs one of its own.
export function whole({ head, was }, title, body) {
  if (head === null) return { content: body.trim(), ...(title !== was && { title }) };
  if (title === was) return { content: `${head}\n${body}`.trim() };
  if (!title) return { content: body.trim(), head: null };
  const lines = head.split("\n");
  const at = lines.findIndex((l) => plain(l));
  lines[at] = (lines[at].match(/^\s*(?:#{1,6}|[-*>]|\d+\.)\s+/)?.[0] ?? "") + title;
  const content = `${lines.join("\n")}\n${body}`.trim();
  // Too long for a first line, or read as something else: then it is kept as a real title.
  return titleOf({ content }) === title ? { content, head: lines.join("\n") } : { content: body.trim(), title, head: null };
}

// Memos that hold every word, title matches first, then the newest. `line` is where the text matched.
export function seek(memos, query) {
  const words = flat(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const has = (t) => words.every((w) => flat(t).includes(w));
  // "#여행" looks for the tag only.
  const tagged = (m, w) => [...tagsOf(m)].some((t) => t.startsWith(w.slice(1)));
  const holds = (m) => {
    const t = flat(`${titleOf(m)}\n${bare(m.content || "")}`);
    return words.every((w) => (/^#./.test(w) ? tagged(m, w) : t.includes(w)));
  };
  return memos
    .filter(holds)
    .map((m) => {
      const { t, rest } = face(m);
      const lines = rest.split("\n").map(plain).filter(Boolean);
      const at = lines.find((l) => words.some((w) => flat(l).includes(w)));
      // A long line starts a little before the word, so the word is in sight.
      const i = at ? Math.min(...words.map((w) => flat(at).indexOf(w)).filter((n) => n >= 0)) : 0;
      return { m, t, line: at ? (i > 16 ? "…" + at.slice(i - 10) : at) : lines[0] || "", named: has(t) };
    })
    .sort((a, b) => b.named - a.named || (b.m.created_at || "").localeCompare(a.m.created_at || ""));
}

// ---- Links: ids kept with the memo and [[title]] written in its text. Memos with one #tag are kin ----
export function linked(memo, memos) {
  const ids = new Set(memo.links || []);
  const names = new Set([...(memo.content || "").matchAll(LINK)].map((x) => x[1].trim()));
  return memos.filter((m) => m.id !== memo.id && (ids.has(m.id) || (names.size > 0 && names.has(titleOf(m)))));
}
export function kin(memo, memos) {
  const tags = tagsOf(memo);
  return tags.size ? memos.filter((m) => m.id !== memo.id && [...tagsOf(m)].some((t) => tags.has(t))) : [];
}
// The lines to draw, as [a, b, a tag joins them, there is one of the other kind too]. Memos with the
// same tag are joined into one group by the shortest lines that reach them all, because a line for every
// pair would hide the board. A pair that is also joined by hand gets both lines, so a tag's line never
// breaks off on the way.
export function edges(memos) {
  const hand = new Map();
  const tags = new Map();
  const add = (a, b, tag = false) => {
    const [first, second] = a.id < b.id ? [a, b] : [b, a];
    if (a !== b) (tag ? tags : hand).set(`${first.id} ${second.id}`, [first, second, tag]);
  };
  const byId = new Map(memos.map((m) => [m.id, m]));
  const byName = new Map();
  const byTag = new Map();
  const put = (map, key, m) => map.set(key, [...(map.get(key) || []), m]);
  for (const m of memos) {
    put(byName, titleOf(m), m);
    for (const t of tagsOf(m)) put(byTag, t, m);
  }
  for (const a of memos) {
    for (const id of a.links || []) if (byId.has(id)) add(a, byId.get(id));
    for (const x of (a.content || "").matchAll(LINK)) for (const b of byName.get(x[1].trim()) || []) add(a, b);
  }
  const far = (a, b) => Math.hypot(a.board_x - b.board_x, a.board_y - b.board_y) || 0;
  for (const group of byTag.values()) {
    const [first, ...rest] = group;
    const away = new Map(rest.map((m) => [m, { d: far(first, m), to: first }]));
    while (away.size) {
      let next = null;
      for (const m of away.keys()) if (!next || away.get(m).d < away.get(next).d) next = m;
      add(next, away.get(next).to, true);
      away.delete(next);
      for (const [m, near] of away) if (far(next, m) < near.d) away.set(m, { d: far(next, m), to: next });
    }
  }
  return [...hand, ...tags].map(([key, line]) => [...line, hand.has(key) && tags.has(key)]);
}

// ---- Markdown. The text is escaped first, so nothing in a memo becomes a tag ----
const inline = (s) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(LINK_OR_TAG, (_, link, tag) =>
      link ? `<a role="link" tabindex="0" data-link="${link}">${link}</a>` : `<a role="link" tabindex="0" data-tag="${tag}">#${tag}</a>`);
const RULES = [
  [/^(#{1,3})\s+(.*)/, (m) => `<h${m[1].length + 3}>${inline(m[2])}</h${m[1].length + 3}>`],
  [/^\s*[-*]\s+\[([ xX])\]\s*(.*)/, (m, n) => `<p class="ck2${m[1] === " " ? "" : " ok"}" role="checkbox" tabindex="0" aria-checked="${m[1] !== " "}" data-line="${n}"><i></i><span>${inline(m[2])}</span></p>`],
  [/^\s*[-*]\s+(.*)/, (m) => `<p class="mli"><i></i><span>${inline(m[1])}</span></p>`],
  [/^\s*(\d+)\.\s+(.*)/, (m) => `<p class="mli"><em>${m[1]}</em><span>${inline(m[2])}</span></p>`],
  [/^>\s?(.*)/, (m) => `<blockquote>${inline(m[1])}</blockquote>`],
];
const row = (line, n) => {
  if (!line.trim()) return "<br>";
  for (const [re, html] of RULES) {
    const m = line.match(re);
    if (m) return html(m, n);
  }
  return `<p>${inline(line)}</p>`;
};
// `from` is the line of the memo that `text` starts on, so a box knows its own line. Each line
// becomes one element, with its pictures and links below its words. Without `fileUrl` those are left out.
export function markdown(text, from = 0, fileUrl) {
  return text
    .split("\n")
    .map((line, i) => {
      const { words, items } = split(line);
      if (!items.length) return row(line, i + from);
      const said = words.trim() ? row(words, i + from) : "";
      return fileUrl ? `<div class="mrow">${said}${items.map((x) => show(x, fileUrl)).join("")}</div>` : said;
    })
    .join("");
}
// On a card, lines that only point to another memo are left out: the board draws those.
export const card = (text) => markdown(text.split("\n").filter((l) => split(l).words.trim() && !/^\s*(\[\[[^[\]]+\]\]\s*)+$/.test(l)).slice(0, 8).join("\n"));

export function tick(content, line) {
  const lines = content.split("\n");
  if (lines[line] == null) return content;
  lines[line] = lines[line].replace(/^(\s*[-*]\s+\[)([ xX])\]/, (_, a, x) => `${a}${x === " " ? "x" : " "}]`);
  return lines.join("\n");
}

// ---- Places ----
const placed = (m) => Number.isFinite(m.board_x) && Number.isFinite(m.board_y);
const hits = (x, y, m) => Math.abs(m.board_x - x) < SIZE + 8 && Math.abs(m.board_y - y) < SIZE + 8;

// The free spot nearest to (cx, cy).
export function freeSpot(memos, cx, cy) {
  const taken = memos.filter(placed);
  let best = null;
  for (let i = -8; i <= 8; i++) {
    for (let j = -8; j <= 8; j++) {
      const x = Math.round(cx + i * 40);
      const y = Math.round(cy + j * 40);
      const d = Math.hypot(x - cx, y - cy);
      if ((!best || d < best.d) && !taken.some((m) => hits(x, y, m))) best = { x, y, d };
    }
  }
  if (best) return { x: best.x, y: best.y };
  return { x: Math.round(cx), y: Math.max(...taken.map((m) => m.board_y)) + SIZE + GAP };
}

// First places for memos that never had one: rows below everything else, newest first.
export function firstPlaces(memos) {
  const rest = memos.filter((m) => !placed(m)).sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  const old = memos.filter(placed);
  const x0 = old.length ? Math.min(...old.map((m) => m.board_x)) : 0;
  const y0 = old.length ? Math.max(...old.map((m) => m.board_y)) + SIZE + GAP : 0;
  const cols = Math.max(2, Math.ceil(Math.sqrt(rest.length)));
  return rest.map((m, i) => ({
    id: m.id,
    x: x0 + (i % cols) * (SIZE + GAP),
    y: y0 + Math.floor(i / cols) * (SIZE + GAP),
    color: i % COLORS,
  }));
}

// ---- What '할 일 찾기' found ----
const DAY = "일월화수목금토";
export const isPlan = (c) => c.candidate_type === "schedule_candidate" && !!c.due_date_kst && !!c.due_time_kst;
export function when(c) {
  const d = c.due_date_kst;
  const date = d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8))} ${DAY[new Date(d + "T00:00:00Z").getUTCDay()]}` : "";
  return [date, c.due_time_kst].filter(Boolean).join(" ") || "날짜 없음";
}
// Still waiting for a yes or no, or approved lately without being saved.
export function unsettled(candidates, now) {
  return candidates.filter((c) =>
    c.review_status === "pending" ||
    (c.review_status === "approved" && c.registration && c.registration.state !== "done" && now - Date.parse(c.updated_at) < 3 * 86_400_000));
}
