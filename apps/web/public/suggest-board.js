// The card shown when nothing is left today. It only offers: nothing is added, and no AI
// is asked, until the owner presses a button.
import { esc, todayKst } from "./now-model.js";
import { values } from "./replan-model.js";
import { minutesLeft } from "./today-model.js";
import { PER_PAGE, ideas } from "./suggest-model.js";

export const SUGGEST_CARD = `<section id="sug" aria-labelledby="sgh" hidden></section>`;
export const SUGGEST_DIALOG = `<dialog id="aiq" class="sheet" aria-labelledby="aqh"><div class="hd"><h2 id="aqh">AI에게 물어볼까요?</h2><button type="button" id="aqx" aria-label="닫기">✕</button></div><dl><dt>보내는 것</dt><dd>에너지 모드, 남은 시간, 적어 둔 목표, 최근에 끝낸 일 이름</dd><dt>보내지 않는 것</dt><dd>메모, 약속, 모드를 바꾼 이유, 위치</dd><dt>비용</dt><dd>한 번에 1원 안팎, 한 달 한도 안에서만</dd></dl><button class="go" type="button" id="aqg">물어보기</button><p class="hint">이 안내는 처음 한 번만 나와요. 누를 때만 AI를 써요.</p></dialog>`;

const KEY = "sonseo.suggest.v1";
const PUT = "sonseo.calendar.put.v1";
const FAILED = {
  AI_LIMIT: "AI 한도를 다 써서 적어 둔 일을 보여 줘요",
  AI_OFF: "AI 연결이 꺼져 있어서 적어 둔 일을 보여 줘요",
};

export function mountSuggest({ card: $c, overlay: $o, tasks, api, connected, nowFn, storage, say, render, mode, aiReady, bringForward, letGo }) {
  const today = () => todayKst(nowFn());
  const read = (name) => {
    try {
      return JSON.parse(storage?.getItem(name) || "null") || {};
    } catch {
      return {};
    }
  };
  const kept = { asked: false, used: [], ...read(KEY) };
  const save = () => {
    try {
      storage?.setItem(KEY, JSON.stringify(kept));
    } catch {}
  };
  let memos = [];
  let fromAi = null; // What the AI answered, until one is chosen or the owner goes back.
  let suited = "";
  let turn = 0;
  let shown = false;
  let asking = false;
  let adding = false;
  let list = [];
  let html = "";

  async function loadMemos() {
    if (!connected()) return void (memos = []);
    const r = await api("/api/memos", { timeoutMs: 15000 }).catch(() => null);
    if (!r?.ok || !Array.isArray(r.data?.items)) return;
    memos = r.data.items;
    render();
  }

  function sync(visible) {
    const host = $c("sug");
    host.hidden = !visible;
    if (!visible) {
      shown = false;
      return;
    }
    if (!shown) {
      shown = true;
      turn = 0;
      loadMemos();
    }
    const state = tasks.getState();
    const energy = mode();
    // An answer meant for another mode or day no longer fits.
    const now = `${energy} ${today()}`;
    if (now !== suited) {
      suited = now;
      fromAi = null;
      turn = 0;
    }
    list = fromAi || ideas({ ...state, memos, put: read(PUT), used: kept.used, today: today(), mode: energy });
    const size = PER_PAGE[energy];
    const start = (turn % Math.max(1, Math.ceil(list.length / size))) * size;
    const rows = list
      .slice(start, start + size)
      .map((x, i) => `<div class="or"><div><b>${esc(x.t)}</b><small>${x.len}분, ${esc(x.from)}</small></div><button type="button" class="pb" data-pick="${start + i}"${adding ? " disabled" : ""}>할래요</button></div>`)
      .join("");
    const ask = fromAi
      ? '<button type="button" class="tx" data-do="back">적어 둔 일에서 고르기</button>'
      : aiReady()
        ? `<button type="button" class="tx" data-do="ask"${asking ? " disabled" : ""}>${asking ? "AI에게 물어보고 있어요" : "AI에게 새로 물어보기"}</button>`
        : "";
    const next = `<header><h3 id="sgh">${fromAi ? "AI가 떠올린 일" : "이건 어때요?"}</h3>${list.length > size ? '<button type="button" class="tx" data-do="more">다른 제안</button>' : ""}</header>${rows || '<p class="empty">적어 둔 일이 없어요.</p>'}${ask}`;
    if (next !== html) host.innerHTML = html = next;
  }

  // ---- Choosing one ----
  async function pick(idea) {
    if (!idea || adding) return;
    adding = true;
    render();
    const added = `${idea.t}, 오늘 할 일에 넣었어요`;
    const undo = idea.id ? await move(idea.id) : await add(idea);
    adding = false;
    if (undo) {
      fromAi = null;
      turn = 0;
      say(added, undo);
    }
    render();
  }
  // The same task, moved to today without a set time so that no alarm is made for it.
  async function move(id) {
    const x = tasks.replan.find(id);
    const before = x && { ...values(x) };
    const old = x && { d: x.d, time: x.time };
    const write = async (to, expected) => {
      const row = tasks.replan.find(id);
      if (!row) return false;
      const from = { d: row.d, time: row.time };
      tasks.replan.touch([row.id]);
      Object.assign(row, to);
      tasks.replan.refresh();
      const next = values(row);
      let ok = false;
      await tasks.replan.enqueue(async () => {
        const r = await tasks.replan.update(id, { due_date: next.due_date, due_time: next.due_time, expected });
        ok = !!r.ok;
        if (ok) return;
        const now = tasks.replan.find(id);
        if (now && now.d === to.d && now.time === to.time) Object.assign(now, from);
        tasks.replan.refresh();
      });
      return ok && next;
    };
    const state = tasks.getState();
    const after = x && !state.blocked && (await write({ d: today(), time: "" }, before));
    if (!after) return void say("오늘로 옮기지 못했어요. 할 일에서 확인해 주세요");
    bringForward(id);
    return async () => {
      letGo(id);
      if (!(await write(old, after))) say("되돌리지 못했어요. 할 일에서 날짜를 확인해 주세요");
      render();
    };
  }
  async function add(idea) {
    say("오늘 할 일에 넣고 있어요");
    const r = await tasks.addNoDate(idea.t, today(), idea.len);
    if (!r.ok) return void say("넣었는지 확인하지 못했어요. 할 일을 먼저 확인해 주세요");
    if (idea.memo) {
      kept.used = [...kept.used.filter((t) => t !== idea.t), idea.t].slice(-200);
      save();
    }
    bringForward(r.id);
    return async () => {
      const x = tasks.replan.find(r.id);
      if (!x) return;
      letGo(r.id);
      const expected = values(x);
      const restore = tasks.replan.detach(r.id);
      kept.used = kept.used.filter((t) => t !== idea.t);
      save();
      tasks.replan.refresh();
      await tasks.replan.enqueue(async () => {
        const gone = await tasks.replan.update(r.id, { expected, whole: true }, "delete");
        if (gone.ok) return;
        restore();
        tasks.replan.refresh();
        say("되돌리지 못했어요. 할 일을 확인해 주세요");
      });
    };
  }

  // ---- Asking the AI ----
  async function ask() {
    if (asking) return;
    asking = true;
    render();
    const r = await api("/api/suggest", {
      method: "POST",
      timeoutMs: 40000,
      body: JSON.stringify({ owner_pressed: true, energy_mode: mode(), minutes_left: Math.max(0, Math.min(1440, Math.floor(minutesLeft(nowFn())))) }),
    }).catch(() => null);
    asking = false;
    if (r?.ok && r.data?.ok && r.data.ideas?.length) {
      fromAi = r.data.ideas.map((x) => ({ t: String(x.title), len: Number(x.minutes), from: "새로 떠올린 일" }));
      turn = 0;
    } else say(FAILED[r?.data?.code] || "AI가 답하지 못해서 적어 둔 일을 보여 줘요");
    render();
  }
  $o("aqx").onclick = () => $o("aiq").close();
  $o("aqg").onclick = () => {
    kept.asked = true;
    save();
    $o("aiq").close();
    ask();
  };
  $c("sug").onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.pick) return pick(list[Number(b.dataset.pick)]);
    if (b.dataset.do === "ask") return kept.asked ? ask() : $o("aiq").showModal();
    if (b.dataset.do === "more") turn++;
    if (b.dataset.do === "back") {
      fromAi = null;
      turn = 0;
    }
    render();
  };
  return { sync };
}
