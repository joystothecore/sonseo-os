// Drawing the list: rows, groups and headings for each tab and order.
import { todayKst } from "./now-model.js";
import { targets } from "./overdue-model.js";
import { N } from "./tasks-dial.js";
import { esc } from "./tasks-html.js";
import {
  chain, day, dead, group as grp, md, off, selected, sorts, split, taskLength
} from "./tasks-model.js";
import { lightTasks } from "./today-model.js";

export function addView(hub) {
  const { root, $, S } = hub;

  // Low energy shows only short tasks and rest shows none, until the owner asks to see
  // everything. Leaving the tab brings the short view back.
  hub.energy = "normal";
  hub.showAll = false;
  function drawSoft() {
    const soft = hub.energy !== "normal" && !hub.showAll;
    root.querySelector("main").classList.toggle("soft", soft);
    $("soft").hidden = !soft;
    if (!soft) return;
    const rest = hub.energy === "rest";
    const rows = rest ? [] : lightTasks(S, todayKst());
    $("sfp").textContent = rest
      ? "쉬는 날이라 할 일은 접어 뒀어요. 못 한 일로 세지 않아요."
      : rows.length
        ? "30분 안에 끝나는 것만 골랐어요"
        : "30분 안에 끝나는 일은 없어요";
    $("sfl").hidden = !rows.length;
    $("sfl").innerHTML = rows
      .map((x) => `<button type="button" class="sr" data-id="${esc(x.id)}"><b>${taskLength(x, S.chk)}분</b><i></i><span>${esc(x.t)}</span></button>`)
      .join("");
    $("sfb").textContent = rest ? "그래도 볼래" : "전체 보기";
  }
  $("sfl").onclick = (e) => {
    const b = e.target.closest("[data-id]");
    if (b) hub.open(hub.find(b.dataset.id));
  };
  $("sfb").onclick = () => {
    hub.showAll = true;
    draw();
  };
  const STAR =
    '<svg class="st" viewBox="0 0 24 24" aria-label="별표"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z"/></svg>';
  const pr = (k) => (k ? `<span class="p p${k}">${k}순위</span>` : "");
  function row(x, rank, right) {
    const o = S.open.includes(x.id) != (grp(x) == 0);
    const on = S.chk.includes(x.id);
    const late = S.tab == 3;
    return `<div class="r ${on ? "ok" : ""}"><button class="ck" ${x.arc ? "hidden" : ""} data-ck="${esc(x.id)}" aria-pressed="${on}" aria-label="${esc(x.t)} 체크"><i></i></button><button class="op" data-ed="${esc(x.id)}"><span class="t">${esc(x.t)}${rank ? pr(x.rank) : ""}${x.star ? STAR : ""}</span>${dead(x)}${x.m ? `<span class="m">${esc(x.m)}</span>` : ""}</button><span class="w ${right == "d" ? "d" : ""}">${right == "d" ? (day(x) ? md(day(x)) : "") : right == "t" ? esc(x.time || "") : ""}</span>${x.sub.length ? `<div class="su">${o ? x.sub.map((s, i) => `<div class="${on || S.chk.includes(s.id) ? "ok" : ""}"><button class="ck" ${x.arc ? "hidden" : ""} ${s.id ? "" : "disabled"} data-ck="${esc(s.id)}" aria-pressed="${on || S.chk.includes(s.id)}" aria-label="${esc(s.t)} 체크"><i></i></button>${esc(s.t)}${pr(s.rank)}</div>`).join("") : `<button class="dl" style="min-height:34px" data-op="${esc(x.id)}">하위 할 일 ${x.sub.length}개 펼치기</button>`}</div>` : ""}${late ? `<div class="ac"><button data-arc="${esc(x.id)}">${x.arc ? "꺼내기" : "보관"}</button><button data-ed="${esc(x.id)}">수정</button></div>` : ""}</div>`;
  }
  const ranks = (a) =>
    split(a, (x) => x.rank)
      .map(
        ([k, b]) =>
          `<div class="rh r${k}">${k ? k + "순위" : "순위 없음"}</div>` +
          b.map((x) => row(x)).join(""),
      )
      .join("");
  const times = (a) =>
    split(a, (x) => x.time)
      .map(([k, b]) => `<div class="th">${k || "시간 없음"}</div>` + ranks(b))
      .join("");
  const days = (a, f) =>
    split([...a].sort(chain(day)), day)
      .map(([k, b]) => {
        const o = off(k);
        return `<section class="in"><div class="dh"><b>${o == 1 ? "내일" : md(k)}</b><span>${o == 1 ? md(k) : o > 0 ? o + "일 뒤" : -o + "일 전"}</span></div>${f(b.sort(sorts[S.mode]))}</section>`;
      })
      .join("");
  const heads = (r) => (a) =>
    split(a, (x) => x.rank)
      .map(
        ([k, b]) =>
          `<div class="th ${k == 1 ? "r1" : ""}">${k ? k + "순위" : "순위 없음"}</div><div class="flat">${b.map((x) => row(x, 0, r)).join("")}</div>`,
      )
      .join("");
  function body(g, a) {
    a = [...a].sort(sorts[S.mode]);
    const flat = (r) => (b) =>
      `<div class="flat">${b.map((x) => row(x, 1, r)).join("")}</div>`;
    if (S.mode == 0)
      return g == 1 ? days(a, heads("t")) : heads(g == 3 ? "d" : "t")(a);
    if (g == 1) return days(a, S.mode == 1 ? times : flat("t"));
    if (S.mode == 1)
      return g == 0 ? times(a) : g == 2 ? ranks(a) : days(a, times);
    return flat(g == 3 ? "d" : "t")(a);
  }
  const live = () => S.items.filter((x) => !x.arc),
    picked = () =>
      S.tab === 3 && S.box ? [] : selected(S.items, S.tab, S.chk);
  let drawn = "";
  function draw() {
    drawSoft();
    const G = [0, 1, 2, 3].map((g) => live().filter((x) => grp(x) == g));
    N.forEach((t, i) => {
      const b = $("t" + i);
      const c = i < 4 ? G[i].length : live().length;
      b.textContent = i == S.tab ? `${t} ${c}` : t;
      b.setAttribute("aria-label", `${t} ${c}개`);
      b.setAttribute("aria-selected", i == S.tab);
      b.tabIndex = i == S.tab ? 0 : -1;
    });
    $("home").setAttribute(
      "aria-label",
      S.tab ? "할 일, 오늘로 돌아가기" : "할 일, 새로 고침",
    );
    const c = picked().length;
    $("push").className = c ? "on" : "";
    $("dial").classList.toggle("on", c > 0);
    $("push").innerHTML = "PUSH" + (c ? `<small>${c}개 정리</small>` : "");
    $("push").setAttribute("aria-label", `체크한 할 일 ${c}개 완료하고 숨기기`);
    const box = S.items.filter((x) => x.arc);
    const shown = [S.tab, S.mode, S.box].join();
    const top = shown === drawn ? $("list").scrollTop : 0;
    drawn = shown;
    $("list").innerHTML =
      S.tab == 3
        ? `<div class="pt"><button data-box="" aria-pressed="${!S.box}">지난 할 일 ${G[3].length}</button><button data-box="1" aria-pressed="${S.box}">보관함 ${box.length}</button></div>${!S.box && targets(S.items, S.chk).length ? `<button type="button" class="ovb" data-ov="1">하나씩 보기</button>` : ""}` +
          ((S.box ? box : G[3]).length
            ? body(3, S.box ? box : G[3])
            : `<p class="no">${S.box ? "보관한 할 일이 없어요." : "지난 할 일이 없어요."}</p>`)
        : S.tab < 4
          ? G[S.tab].length
            ? body(S.tab, G[S.tab])
            : `<p class="no">할 일이 없어요.</p>`
          : G.map((a, g) =>
              a.length
                ? `<button type="button" class="sg" data-sg="${g}" aria-expanded="${S.groups.includes(g)}"><span><b>${g == 3 ? "지난 할 일" : N[g]} ${a.length}</b>${S.groups.includes(g) ? "" : `<small>${esc(a.slice(0, 2).map((x) => x.t).join(", "))}${a.length > 2 ? ` 외 ${a.length - 2}개` : ""}</small>`}</span></button>` +
                  (S.groups.includes(g) ? body(g, a) : "")
                : "",
            ).join("");
    $("list").scrollTop = top;
    [0, 1, 2].forEach((i) => {
      $("s" + i).setAttribute("aria-checked", i == S.mode);
      $("s" + i).tabIndex = i == S.mode ? 0 : -1;
    });
    $("th").style.transform = `translateX(${S.mode * 100}%)`;
  }

  Object.assign(hub, { draw, drawSoft, picked });
}
