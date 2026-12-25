// What could be done on a day with nothing left, out of what is already written down.
// No AI here.
import { group, ownDay, taskLength } from "./tasks-model.js";
import { liveTasks } from "./now-model.js";
import { shift } from "./replan-model.js";

export const LONGEST = Object.freeze({ normal: 60, low: 30 });
export const PER_PAGE = Object.freeze({ normal: 2, low: 1 });
const MEMO_MINUTES = 15;

const clean = (t) => t.replace(/\[\[|\]\]|\*\*|__|`/g, "").trim();
const firstLine = (memo) => {
  const t = clean(String(memo.title || memo.content || "").trim().split("\n")[0].replace(/^(#+|[-*]( \[[ xX]\])?)\s+/, ""));
  return t.length > 14 ? `${t.slice(0, 14)}…` : t;
};

export function ideas({ items, chk = [], memos = [], put = {}, used = [], today, mode = "normal" }) {
  const low = mode === "low";
  const open = liveTasks(items).filter((x) => !chk.includes(x.id) && !x.id.startsWith("local-"));
  const of = (list, from) =>
    list
      .map((x) => ({ id: x.id, t: x.t, len: taskLength(x, chk), from }))
      .filter((i) => i.len <= LONGEST[mode])
      .sort((a, b) => a.len - b.len);
  const loose = open.filter((x) => group(x, today) === 2);
  const names = new Set([...items, ...items.flatMap((x) => x.sub || [])].map((x) => x.t.trim()).concat(used));
  const lines = [];
  for (const memo of memos)
    for (const [, text] of String(memo.content || "").matchAll(/^\s*[-*] \[ \] +(.+)$/gm)) {
      const t = clean(text).slice(0, 200);
      if (!t || names.has(t)) continue;
      names.add(t);
      lines.push({ t, len: MEMO_MINUTES, from: `메모 '${firstLine(memo)}'에서`, memo: true });
    }
  const all = [
    ...of(loose.filter((x) => !put[x.id]), "시간을 안 정한 일"),
    ...of(open.filter((x) => group(x, today) === 3), "전에 못 한 일"),
    ...of(loose.filter((x) => put[x.id]), "미뤄 둔 일"),
    ...lines,
    ...(low ? [] : of(open.filter((x) => x.d && ownDay(x.d, x.time) === shift(today, 1)), "내일 할 일 미리")),
  ];
  return low ? all.sort((a, b) => a.len - b.len) : all;
}
