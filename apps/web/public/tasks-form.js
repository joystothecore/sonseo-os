// The window of one task: dates, times, length, rank and subtasks.
import { hm } from "./now-model.js";
import {
  autoLength, dates, iso, lengthChoices, md, openSubtasks, ownDay, pickedLength, plannedDate,
  slots
} from "./tasks-model.js";

export function addForm(hub) {
  const { root, $, api, S } = hub;
  Object.assign(hub, { chips, lengths, open, suggest });

  hub.ed = null;
  hub.original = null;
  hub.ownLength = false;

  function chips() {
    const c = (k, v, t, on) =>
      `<button type="button" data-${k}="${v}" aria-pressed="${on}">${t}</button>`;
    const time = $("time").value,
      date = $("date").value || (time ? iso() : ""),
      planned = plannedDate(hub.original, date, time),
      own = $("date").value && ownDay(planned, time);
    $("night").hidden = planned === date;
    $("night").textContent = planned === date ? "" : `${time}은 ${md(planned)} 날짜로 저장돼요`;
    $("dch").innerHTML =
      dates($("dead").value)
        .map(([k, t]) => c("date", iso(k), t || md(iso(k)), own == iso(k)))
        .join("") + ($("date").value ? c("date", "", "지우기", false) : "");
    $("tch").innerHTML =
      slots(
        events,
        hub.all().filter((x) => x.id !== hub.ed.id),
        $("date").value || iso(),
      )
        .map((t) => c("time", t, t, $("time").value == t))
        .join("") + ($("time").value ? c("time", "", "지우기", false) : "");
    $("ranks").innerHTML = ["없음", "1순위", "2순위", "3순위"]
      .map((t, i) => c("rank", i, t, hub.ed.rank == i))
      .join("");
    $("star").setAttribute("aria-pressed", hub.ed.star);
    lengths();
  }
  function lengths() {
    $("lrow").hidden = !!hub.ed.parentId;
    const auto = autoLength(hub.ed, S.chk),
      choices = lengthChoices(hub.ed, S.chk),
      own = hub.ownLength || !choices.some((m) => pickedLength(m, hub.ed.len, auto)),
      typed = $("ml")?.value,
      open = openSubtasks(hub.ed, S.chk);
    const chip = (v, t, on) =>
      `<button type="button" data-len="${v}" aria-pressed="${on}">${t}</button>`;
    $("lch").innerHTML =
      choices
        .map((m) =>
          chip(
            m ?? "auto",
            m ? hm(m) : hub.ed.sub.length && open ? `하위 ${open}개, ${hm(auto)}` : hm(auto),
            !own && pickedLength(m, hub.ed.len, auto),
          ),
        )
        .join("") +
      chip("own", "직접", own) +
      (own
        ? `<input id="ml" type="number" inputmode="numeric" min="5" max="600" aria-label="걸리는 시간, 분">`
        : "");
    if (own) $("ml").value = typed ?? hub.ed.len ?? auto;
  }
  let scheduleDay, events;
  async function suggest() {
    const date = $("date").value || iso();
    if (date === scheduleDay) return;
    scheduleDay = date;
    events = null;
    chips();
    if (!hub.liveMode) {
      events = [];
      chips();
      return;
    }
    try {
      const r = await api("/api/schedule?start=" + date + "&end=" + date, {
        timeoutMs: 20000,
      });
      if (date === scheduleDay && r.ok && r.data.ok && !r.data.degraded) {
        events = r.data.events;
        chips();
      }
    } catch {}
  }
  function children() {
    const box = $("children");
    box.replaceChildren();
    lengths();
    if (hub.original?.parentId) return;
    function move(i, j) {
      if (j < 0 || j >= hub.ed.sub.length || i === j) return;
      hub.ed.sub.splice(j, 0, hub.ed.sub.splice(i, 1)[0]);
      children();
      box.children[j].firstChild.focus();
    }
    hub.ed.sub.forEach((s, i) => {
      const line = document.createElement("div");
      line.className = "child";
      line.innerHTML =
        '<button type="button" class="handle" aria-label="순서 변경">☰</button><button type="button" class="ck" aria-label="체크"><i></i></button><input required aria-label="하위 할 일"><select aria-label="순위"><option value="0">없음</option><option>1</option><option>2</option><option>3</option></select><button type="button" aria-label="삭제">×</button>';
      const [handle, check, input, rank, remove] = line.children;
      input.value = s.t;
      rank.value = s.rank;
      input.oninput = () => (s.t = input.value);
      rank.onchange = () => (s.rank = +rank.value);
      check.disabled = !!hub.ed.arc;
      check.setAttribute(
        "aria-pressed",
        s.id ? S.chk.includes(s.id) : !!s.checked,
      );
      check.onclick = () => {
        if (s.id) hub.toggle(s.id);
        else s.checked = !s.checked;
        children();
      };
      remove.onclick = () => {
        hub.ed.sub.splice(i, 1);
        children();
      };
      handle.onkeydown = (e) => {
        if (["ArrowUp", "ArrowDown"].includes(e.key)) {
          e.preventDefault();
          move(i, i + (e.key === "ArrowUp" ? -1 : 1));
        }
      };
      handle.onpointerdown = (e) => handle.setPointerCapture(e.pointerId);
      handle.onpointerup = (e) => {
        const target = root
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest(".child");
        if (target) move(i, [...box.children].indexOf(target));
      };
      box.append(line);
    });
    const more = document.createElement("button");
    more.id = "more";
    more.type = "button";
    more.textContent = "+ 하위 할 일 추가";
    more.onclick = () => {
      hub.ed.sub.push({ t: "", rank: 0, sub: [], key: crypto.randomUUID() });
      children();
      box.children[hub.ed.sub.length - 1].querySelector("input").focus();
    };
    box.append(more);
  }
  function open(x, draft) {
    if (!hub.writable()) return;
    if (x && x.id.startsWith("local-") && !draft)
      return hub.say("추가 중이에요. 잠시만 기다려 주세요.");
    hub.original = x;
    hub.ownLength = false;
    $("ml")?.remove();
    $("title").setCustomValidity("");
    hub.ed = structuredClone(
      draft ||
        x || { rank: 0, star: false, sub: [], d: S.tab === 0 ? iso() : "" },
    );
    $("dt").textContent = x ? "할 일 수정" : "할 일 추가";
    $("save").textContent = x ? "저장" : "추가";
    $("done").hidden = !x || !!x.arc;
    for (const [id, k] of Object.entries({
      title: "t",
      date: "d",
      time: "time",
      dead: "dl",
      memo: "m",
    }))
      $(id).value = hub.ed[k] || "";
    children();
    scheduleDay = null;
    chips();
    suggest();
    $("dlg").showModal();
    $("title").focus();
  }
  $("x").onclick = () => $("dlg").close();
  $("star").onclick = () => {
    hub.ed.star = !hub.ed.star;
    chips();
  };
  $("date").onchange =
    $("time").onchange =
    $("dead").onchange =
      () => {
        chips();
        suggest();
      };
}
