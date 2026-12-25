// What the memo board draws: titles, markdown, links between memos and where they sit.
import { esc } from "./now-model.js";

export const SIZE = 142;
export const COLORS = 4;
const GAP = 18;
const TITLE_CUT = 24;

const EVENT = /^\[([^[\]]+)\]\s+/;
const LINK = /\[\[([^[\]]+)\]\]/g;
const plain = (line) => line.replace(/^\s*(?:#{1,6}\s+|[-*]\s+\[[ xX]\]\s*|[-*>]\s+|\d+\.\s+)/, "").replace(/\*\*|`/g, "").replace(LINK, "$1").trim();
const cleanTitle = (t) => t.replace(/[\s[\]]+/g, " ").trim();

// A memo without a title of its own shows its first line, or the event it was written on.
// `rest` is what is left to read below the title.
export function face(m) {
  const content = m.content || "";
  if (m.title) return { t: m.title, rest: content, from: 0 };
  const event = content.match(EVENT);
  if (event) return { t: event[1], rest: content.slice(event[0].length), from: 0 };
  const lines = content.split("\n");
  const at = lines.findIndex((l) => plain(l));
  if (at < 0) return { t: "새 메모", rest: content, from: 0 };
  const first = cleanTitle(plain(lines[at]));
  if (first.length > TITLE_CUT) return { t: first.slice(0, TITLE_CUT).trim() + "…", rest: content, from: 0 };
  // A box in the first line stays, so it can still be ticked.
  const box = /^\s*[-*]\s+\[[ xX]\]/.test(lines[at]);
  const from = box ? 0 : at + 1;
  return { t: first, rest: lines.slice(from).join("\n"), from };
}
export const titleOf = (m) => face(m).t;

// ---- Links: ids kept with the memo, and [[title]] written in its text ----
export function linked(memo, memos) {
  const ids = new Set(memo.links || []);
  const names = new Set([...(memo.content || "").matchAll(LINK)].map((x) => x[1].trim()));
  return memos.filter((m) => m.id !== memo.id && (ids.has(m.id) || names.has(titleOf(m))));
}
export function edges(memos) {
  const seen = new Map();
  for (const a of memos) {
    for (const b of linked(a, memos)) {
      const key = [a.id, b.id].sort().join(" ");
      if (!seen.has(key)) seen.set(key, [a, b]);
    }
  }
  return [...seen.values()];
}

// ---- Markdown. The text is escaped first, so nothing in a memo becomes a tag ----
const inline = (s) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(LINK, '<a role="link" tabindex="0" data-link="$1">$1</a>');
const RULES = [
  [/^(#{1,3})\s+(.*)/, (m) => `<h${m[1].length + 3}>${inline(m[2])}</h${m[1].length + 3}>`],
  [/^\s*[-*]\s+\[([ xX])\]\s*(.*)/, (m, n) => `<p class="ck2${m[1] === " " ? "" : " ok"}" role="checkbox" tabindex="0" aria-checked="${m[1] !== " "}" data-line="${n}"><i></i><span>${inline(m[2])}</span></p>`],
  [/^\s*[-*]\s+(.*)/, (m) => `<p class="li"><i></i><span>${inline(m[1])}</span></p>`],
  [/^\s*(\d+)\.\s+(.*)/, (m) => `<p class="li"><em>${m[1]}</em><span>${inline(m[2])}</span></p>`],
  [/^>\s?(.*)/, (m) => `<blockquote>${inline(m[1])}</blockquote>`],
];
// `from` is the line of the memo that `text` starts on, so a box knows its own line.
export function markdown(text, from = 0) {
  return text
    .split("\n")
    .map((line, i) => {
      if (!line.trim()) return "<br>";
      for (const [re, html] of RULES) {
        const m = line.match(re);
        if (m) return html(m, i + from);
      }
      return `<p>${inline(line)}</p>`;
    })
    .join("");
}
// On a card, lines that only point to another memo are left out: the board draws those.
export const card = (text) => markdown(text.split("\n").filter((l) => l.trim() && !/^\s*(\[\[[^[\]]+\]\]\s*)+$/.test(l)).slice(0, 8).join("\n"));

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
