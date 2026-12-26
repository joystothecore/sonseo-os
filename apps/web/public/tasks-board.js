import {
  iso,
  md,
  off,
  group as grp,
  tree,
  selected,
  patch,
  day,
  chain,
  split,
  sorts,
  slots,
  dates,
  dead,
  ownDay,
  plannedDate,
  autoLength,
  clampLength,
  lengthChoices,
  openSubtasks,
  pickedLength,
  taskLength,
} from "./tasks-model.js";
import { hm, todayKst } from "./now-model.js";
import { lightTasks } from "./today-model.js";
import { targets } from "./overdue-model.js";
export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
export const valid = (d) =>
  d?.ok && !d.degraded && Array.isArray(d.tasks) && Array.isArray(d.archived);
export function message(code) {
  return (
    {
      TASK_CONFLICT: "다른 곳에서 바뀌어서 다시 불러왔어요.",
      TASK_SAVED_NOT_MOVED: "내용은 저장됐지만 순위는 바꾸지 못했어요.",
      TASK_SUBTASKS_DETACHED: "하위 할 일이 떨어졌을 수 있어요.",
      PROVIDER_WRITE_UNCERTAIN_NO_RETRY:
        "저장 결과를 확인하지 못했습니다. 같은 내용으로 다시 시도해 주세요.",
      TASK_DEADLINE_NOT_SAVED: "마감일이 저장되지 않았어요.",
    }[code] || "저장하지 못했어요. 다시 확인해 주세요."
  );
}
export function attempt(last, data) {
  const signature = JSON.stringify(data);
  return last?.signature === signature
    ? last
    : { signature, key: crypto.randomUUID() };
}
export function queue() {
  let tail = Promise.resolve(),
    pending = 0,
    version = 0;
  return {
    stamp: () => version,
    current: (v) => !pending && v === version,
    busy: () => pending > 0,
    run(fn) {
      pending++;
      version++;
      const result = tail.then(fn).finally(() => pending--);
      tail = result.catch(() => {});
      return result;
    },
  };
}
export async function reopen(state, send) {
  for (const id of state.done) {
    const r = await send(id, "reopen");
    if (!r.ok) state.failed.push(r);
  }
}
export async function push(ids, state, send) {
  state.done = [];
  state.failed = [];
  for (const id of ids) {
    if (state.undo) break;
    const r = await send(id, "complete");
    const done = r.completed_ids || [];
    state.done.push(
      ...done.filter((k) => k === id),
      ...done.filter((k) => k !== id),
    );
    if (!r.ok) state.failed.push(r);
  }
  if (state.undo) await reopen(state, send);
  state.finished = true;
}
export async function save(old, x, send, onCreated = () => {}) {
  const update = patch(old, x);
  for (const s of x.sub)
    if (!s.id && s.key) s.id = old?.sub.find((z) => z.key === s.key)?.id;
  let id = x.id;
  async function write(key, verb, data, token) {
    const r = await send(key, verb, data, token);
    if (!r.ok) throw r;
    return r.task?.id || key;
  }
  async function addSub(s, parentId) {
    s.id = await write(null, "create", { parent_id: parentId, title: s.t, rank: s.rank }, s.key);
    if (!s.id) throw { code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" };
    s.parentId = parentId;
    s.sub = [];
  }
  if (!old) {
    const created = await write(null, "create", update, x.key);
    if (!created) throw { code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" };
    // From here on the task exists, also when a subtask below fails.
    onCreated(created);
    // Google puts each new subtask first, so the last one goes in first.
    for (const s of [...(x.sub || [])].reverse()) await addSub(s, created);
    return created;
  }
  if (Object.keys(update).length) id = await write(id, "update", update);
  const order = [];
  for (const s of old.sub) {
    if (!x.sub.some((z) => z.id === s.id)) await write(s.id, "delete");
    else order.push(s.id);
  }
  for (const s of x.sub.filter((s) => s.id)) {
    const prev = old.sub.find((z) => z.id === s.id);
    if (!prev) throw { code: "TASK_CONFLICT" };
    const fields = {};
    for (const k of ["t", "rank"])
      if (s[k] !== prev[k]) fields[k === "t" ? "title" : k] = s[k];
    if (Object.keys(fields).length) await write(s.id, "update", fields);
  }
  for (const s of x.sub.filter((s) => !s.id)) await addSub(s, id);
  for (const [i, s] of x.sub.entries()) {
    if (order[i] === s.id) continue;
    await write(s.id, "reorder", { previous_id: x.sub[i - 1]?.id || null });
    if (order.includes(s.id)) order.splice(order.indexOf(s.id), 1);
    order.splice(i, 0, s.id);
  }
  return id;
}
export function mountTasks(host, api, connected, publish, onComplete) {
  const root = host.attachShadow({ mode: "open" });
  const $ = (id) => root.getElementById(id);
  root.innerHTML = `<link rel="stylesheet" href="/tasks.css"><main><div class="top"><h1><button id="home">할 일</button></h1><button id="add" aria-label="할 일 추가"><svg viewBox="0 0 18 18"><path d="M9 2v14M2 9h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button></div>
<div class="dial" id="dial" role="tablist" aria-label="보기">
<div id="lbs"></div><button id="push">PUSH</button></div><div class="base"></div>
<div class="sw" id="sw" role="radiogroup" aria-label="정렬"><i id="th"></i><button role="radio" id="s0">우선순위순</button><button role="radio" id="s1">시간순</button><button role="radio" id="s2">최근 추가순</button></div><div id="notice" role="status"></div><div id="list"></div><div id="soft" hidden><p id="sfp"></p><div id="sfl"></div><button type="button" id="sfb"></button></div></main>
<div id="toast" role="status" hidden><span></span><button>되돌리기</button></div>
<dialog id="dlg"><form id="form"><div class="hd"><h2 id="dt">할 일 추가</h2><button type="button" id="x" aria-label="닫기">✕</button></div>
<div class="tt"><input id="title" aria-label="제목" placeholder="할 일 제목" required  autocomplete="off"><button type="button" id="star" aria-label="별표"><svg viewBox="0 0 24 24"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z"/></svg></button></div>
<div class="f"><label for="date">날짜</label><input id="date" type="date"><div class="ch" id="dch"></div></div>
<div class="f"><label for="time">시간</label><input id="time" type="time"><div class="ch" id="tch"></div><small id="night" hidden></small></div>
<div class="f" id="lrow"><span>걸리는 시간</span><div class="ch" id="lch"></div></div>
<div class="f"><label for="dead">마감일</label><input id="dead" type="date"></div>
<div class="f"><span>우선순위</span><div class="ch" id="ranks"></div></div>
<div id="children"></div><label class="ml" for="memo">메모</label><textarea id="memo" placeholder="메모 입력"></textarea>
<div class="bt"><button type="button" id="done">완료 처리</button><button id="save">저장</button></div></form></dialog>
`;
  const T = (t, d, time, rank, o = {}) => ({
    t,
    d: d == null ? "" : iso(d),
    time,
    rank,
    star: !!o.s,
    dl: o.dl == null ? "" : iso(o.dl),
    m: o.m || "",
    sub: o.sub || [],
    u: o.u,
  });
  const init = {
    mode: 1,
    tab: 0,
    open: [],
    chk: ["2"],
    groups: [],
    box: false,
    items: [
      T("공연 의상 고르기", 0, "12:00", 1, { s: 1, dl: 0, u: 5 }),
      T("은행 서류 보내기", 0, "12:00", 1, { u: 9 }),
      T("악기 수리점 전화", 0, "12:00", 2, {
        m: "픽업 가능한 날짜 물어보기",
        u: 12,
      }),
      T("택배 접수", 0, "12:00", 2, { u: 3 }),
      T("합주곡 정리하기", 0, "14:00", 1, {
        s: 1,
        dl: 3,
        m: "세트리스트 초안을 보고 순서를 정한다.\n1. 첫 곡은 템포가 빠른 곡으로\n2. 중간에 쉬어가는 곡 하나\n3. 마지막 곡 후보 두 개 비교",
        sub: [
          ["후보곡 여섯 개 듣기", 1],
          ["멤버에게 순서 공유", 0],
        ],
        u: 11,
      }),
      T("메일함 정리", 0, "", 3, { u: 7 }),
      T("장보기", 1, "19:00", 2, {
        sub: [
          ["우유", 0],
          ["달걀", 0],
          ["세제", 0],
        ],
        u: 10,
      }),
      T("합주실 예약", 1, "", 1, { dl: 1, u: 8 }),
      T("공연 포스터 확인", 3, "15:00", 1, {
        s: 1,
        dl: 5,
        m: "인쇄소에 보내기 전에 날짜와 장소 확인",
        u: 6,
      }),
      T("서랍 정리", 4, "", 3, { u: 2 }),
      T("책장 정리", null, "", 0, { u: 4 }),
      T("신청서 제출", -2, "", 1, {
        dl: -1,
        m: "증명사진 파일 첨부하기",
        u: 1,
      }),
      T("기타 줄 주문", -3, "", 2, { s: 1, u: 0 }),
      T("사진 백업", -5, "", 0, { u: -1 }),
      { ...T("겨울 옷 정리", -12, "", 3, { u: -2 }), arc: true },
    ],
  };

  init.items.forEach((x, i) => {
    x.id = String(i + 1);
    x.len = null;
    x.createdAt = String(x.u + 20);
    x.sub = x.sub.map(([t, rank], j) => ({
      id: x.id + "-" + j,
      t,
      rank,
      sub: [],
      parentId: x.id,
    }));
  });
  let S = init,
    ed,
    original,
    last,
    ownLength = false,
    blocked = false,
    liveMode = false,
    initialLoaded = false,
    readId = 0;
  const listeners = new Set();
  const notify = () => {
    const snap = getState();
    for (const fn of listeners) {
      try {
        fn(snap);
      } catch {}
    }
  };
  let onMutation = () => {};
  let onReview = () => {};
  let checkedConnection = false;
  let supportsDuration = true;
  function getState() {
    return {
      items: S.items,
      replanReady: liveMode ? connected() && initialLoaded && !blocked : checkedConnection && !connected(),
      supportsDuration,
      chk: S.chk,
      blocked,
      liveMode,
      initialLoaded: liveMode ? initialLoaded : true,
    };
  }
  const q = queue(),
    aliases = new Map();
  function resolve(id) {
    while (aliases.has(id)) id = aliases.get(id);
    return id;
  }
  const all = () => S.items.flatMap((x) => [x, ...x.sub]);
  const find = (id) => all().find((x) => x.id === resolve(id));
  const storageKey = () => "tasks.checked." + (liveMode ? "live" : "demo");
  function read(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }
  function remember(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }
  S.mode = read("tasks.sort", 1);
  S.chk = read(storageKey(), S.chk).filter((id) => find(id));
  function refresh() {
    remember(storageKey(), S.chk);
    draw();
    publish(
      S.items
        .filter((x) => !x.arc)
        .flatMap((x) => [x, ...x.sub])
        .filter((x) => x.id)
        .map((x) => ({ id: x.id, title: x.t, dueDate: x.d, dueTime: x.time })),
    );
    notify();
  }
  function block() {
    blocked = true;
    $("notice").textContent =
      "할 일 연결을 점검해 주세요. 저장은 잠시 중지됩니다.";
    notify();
  }
  async function load() {
    if (q.busy()) return;
    if (!connected()) {
      if (liveMode) block();
      return;
    }
    const stamp = q.stamp(),
      seq = ++readId;
    if (!liveMode) {
      $("dlg").close();
      $("toast").hidden = true;
      $("toast").lastChild.onclick = null;
      aliases.clear();
      last = null;
      liveMode = true;
      initialLoaded = false;
      S.items = [];
      S.chk = read(storageKey(), []);
      blocked = true;
      refresh();
    }
    let res;
    try {
      res = await api("/api/tasks", { timeoutMs: 20000 });
    } catch {}
    if (!q.current(stamp) || seq !== readId) return;
    if (!res?.ok || !valid(res.data)) {
      if (
        res?.ok &&
        res.data.ok &&
        !res.data.degraded &&
        Array.isArray(res.data.tasks)
      ) {
        S.items = tree(res.data.tasks);
        initialLoaded = true;
        refresh();
      }
      return block();
    }
    blocked = false;
    supportsDuration = [...res.data.tasks, ...res.data.archived].every(x => Object.hasOwn(x, "durationMin"));
    initialLoaded = true;
    $("notice").textContent = "";
    S.items = [
      ...tree(res.data.tasks),
      ...tree(res.data.archived).map((x) => ({ ...x, arc: true })),
    ];
    S.chk = S.chk.filter((id) => find(id) && !find(id).arc);
    refresh();
  }
  // Low energy shows only short tasks and rest shows none, until the owner asks to see
  // everything. Leaving the tab brings the short view back.
  let energy = "normal";
  let showAll = false;
  function drawSoft() {
    const soft = energy !== "normal" && !showAll;
    root.querySelector("main").classList.toggle("soft", soft);
    $("soft").hidden = !soft;
    if (!soft) return;
    const rest = energy === "rest";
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
    if (b) open(find(b.dataset.id));
  };
  $("sfb").onclick = () => {
    showAll = true;
    draw();
  };
  function writable() {
    if (blocked || liveMode !== connected()) {
      say("연결 상태를 확인해 주세요.");
      return false;
    }
    return true;
  }
  async function send(id, verb, fields = {}, key) {
    id = resolve(id);
    if (!liveMode)
      return {
        ok: true,
        task: { id: id || crypto.randomUUID() },
        completed_ids: [...(find(id)?.sub || []).map((s) => s.id), id],
      };
    try {
      if (!connected()) return { ok: false };
      const r = await api(
        "/api/tasks" + (id ? "/" + encodeURIComponent(id) + "/" + verb : ""),
        {
          method: "POST",
          timeoutMs: 30000,
          headers: key ? { "Idempotency-Key": key } : {},
          body: JSON.stringify({ approval_confirmed: true, ...fields }),
        },
      );
      if (fields.expected && [401,403].includes(r.status)) return {ok:false,code:"DISCONNECTED"};
      const data = r.data;
      if (typeof data.ok !== "boolean" || (!r.ok && data.ok)) throw Error();
      const next = data.task?.id || data.task_id;
      if (id && next && id !== next) {
        const x = find(id);
        if (x) x.id = next;
        aliases.set(id, next);
        S.chk = S.chk.map((k) => (k === id ? next : k));
        refresh();
      }
      if (data.cause === "PROVIDER_WRITE_UNCERTAIN_NO_RETRY")
        return { ...data, code: data.cause };
      if (data.warning) say(message(data.warning));
      return data;
    } catch {
      return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" };
    }
  }
  function enqueue(fn) {
    return q
      .run(fn)
      .catch((e) => say(message(e?.code)))
      .finally(() => {
        if (!q.busy() && (connected() || liveMode)) load();
      });
  }
  window.addEventListener("beforeunload", (e) => {
    if (q.busy()) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  function say(text, action, label = "되돌리기", hold = false) {
    const el = $("toast");
    el.firstChild.textContent = text;
    el.lastChild.hidden = !action;
    el.lastChild.textContent = label;
    el.lastChild.onclick = () => {
      el.hidden = true;
      action?.();
    };
    el.hidden = false;
    clearTimeout(say.timer);
    if (!hold) say.timer = setTimeout(() => (el.hidden = true), 5000);
  }
  function complete(ids) {
    if (!ids.length) return say("먼저 할 일을 체크해 주세요");
    if (!writable()) return;
    const state = {};
    onMutation(ids);
    const checked = [...S.chk];
    const removed = [];
    for (const list of [S.items, ...S.items.map((x) => x.sub)]) {
      for (let i = list.length - 1; i >= 0; i--)
        if (ids.includes(list[i].id))
          removed.unshift({
            parent: S.items.find((p) => p.sub === list)?.id,
            i,
            x: list.splice(i, 1)[0],
          });
    }
    function restore(undo) {
      for (const { parent, i, x } of removed) {
        const list = parent ? find(parent)?.sub : S.items;
        if (!list) continue;
        x.id = resolve(x.id);
        if (undo)
          for (const item of [x, ...x.sub])
            if (checked.includes(item.id) && !S.chk.includes(item.id))
              S.chk.push(item.id);
        if (!undo && state.done.includes(x.id)) continue;
        if (!undo) x.sub = x.sub.filter((s) => !state.done.includes(s.id));
        if (!find(x.id)) list.splice(i, 0, x);
        if (!undo && !S.chk.includes(x.id)) S.chk.push(x.id);
      }
      refresh();
    }
    const removedTopLevel = removed.filter((r) => !r.parent).map((r) => r.x);
    let rewardUndo = null;
    function undo() {
      if (!writable()) return false;
      state.undo = true;
      rewardUndo?.();
      restore(true);
      if (state.finished)
        enqueue(async () => {
          state.failed = [];
          await reopen(state, send);
          if (state.failed.length) say(message(state.failed[0].code));
        });
    }
    refresh();
    say("체크한 할 일을 정리했어요", undo, undefined, true);
    enqueue(async () => {
      await push(ids.map(resolve), state, async (id, verb) => {
        const result = await send(id, verb);
        if (!liveMode && verb === "complete") {
          const row = removed.find((r) => r.x.id === id);
          result.completed_ids = [...(row?.x.sub || []).map((s) => s.id), id];
        }
        return result;
      });
      if (!state.undo) {
        S.chk = S.chk.filter((k) => !state.done.includes(k));
        restore(false);
      }
      const error = state.failed[0];
      let text = error ? message(error.code) : "체크한 할 일을 정리했어요";
      let shown = false;
      if (!state.undo && state.done.length && typeof onComplete === "function") {
        const completedTop = removedTopLevel.filter((x) =>
          state.done.includes(resolve(x.id)),
        );
        const res = onComplete({
          done: state.done,
          failed: state.failed,
          removedTopLevel: completedTop,
          stepParents: removed
            .filter((r) => r.parent && state.done.includes(resolve(r.x.id)))
            .map((r) => resolve(r.parent)),
          undo,
        });
        if (res?.text && !error) text = res.text;
        if (typeof res?.undo === "function") rewardUndo = res.undo;
        shown = Boolean(res?.shown) && !error;
      }
      // The reward screen has its own way back.
      if (shown) $("toast").hidden = true;
      else if (error || !state.undo)
        say(text, !state.undo && state.done.length ? undo : null);
    });
  }
  function archive(x, to, offer = true) {
    if (!writable()) return;
    const checks = [x, ...x.sub]
      .map((s) => s.id)
      .filter((k) => S.chk.includes(k));
    onMutation([x.id]);
    x.arc = to;
    S.chk = S.chk.filter((k) => !checks.includes(k));
    refresh();
    const undo = () => archive(find(x.id) || x, !to, false);
    if (offer)
      say(
        to ? "보관함으로 옮겼어요" : "지난 할 일로 꺼냈어요",
        undo,
        undefined,
        true,
      );
    enqueue(async () => {
      const r = await send(x.id, to ? "archive" : "unarchive");
      if (!r.ok) {
        x.arc = !to;
        S.chk.push(...checks);
        refresh();
        say(message(r.code));
      } else if (offer && x.arc === to)
        say(to ? "보관함으로 옮겼어요" : "지난 할 일로 꺼냈어요", undo);
    });
  }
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
  const N = ["오늘", "예정", "날짜 없음", "지난", "전체"],
    ring = [0, 1, 2, 4, 3],
    mod = (a, b) => ((a % b) + b) % b;
  let A = 0,
    raf;
  const live = () => S.items.filter((x) => !x.arc),
    picked = () =>
      S.tab === 3 && S.box ? [] : selected(S.items, S.tab, S.chk);
  function turn(a) {
    A = a;
    ring.forEach((t, i) => {
      const r = mod(i * 72 + a + 180, 360) - 180,
        q = (r * Math.PI) / 180,
        b = $("t" + t);
      b.style.transform = `translate(${Math.sin(q) * Math.min(150, $("dial").clientWidth / 2 - 42)}px,${22 - Math.cos(q) * 120}px)`;
      b.style.opacity = Math.abs(r) > 98 ? 0 : 1;
      b.style.visibility = Math.abs(r) > 98 ? "hidden" : "visible";
    });
  }
  let drawn = "";
  const idx = (a) => mod(Math.round(-a / 72), 5);
  function spin(to) {
    cancelAnimationFrame(raf);
    const from = A,
      t0 = performance.now();
    if (matchMedia("(prefers-reduced-motion:reduce)").matches) return turn(to);
    const f = (t) => {
      const p = Math.min(1, (t - t0) / 380),
        e = 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2;
      turn(from + (to - from) * e);
      if (p < 1) raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
  }
  const toTab = (t) => {
      const want = -ring.indexOf(t) * 72,
        to = want + 360 * Math.round((A - want) / 360);
      if (S.tab != t) {
        S.tab = t;
        buzz();
        draw();
      }
      spin(to);
    },
    buzz = () => {
      try {
        navigator.vibrate?.(8);
      } catch {}
    };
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
  const set = (m) => {
    if (m != S.mode) buzz();
    S.mode = m;
    remember("tasks.sort", m);
    draw();
  };
  $("lbs").innerHTML = N.map(
    (t, i) =>
      `<button class="lb" role="tab" id="t${i}" data-tab="${i}"></button>`,
  ).join("");
  [0, 1, 2].forEach((i) => ($("s" + i).onclick = () => set(i)));
  const keys = (el, f) =>
    (el.onkeydown = (e) => {
      const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (k) {
        e.preventDefault();
        f(k);
      }
    });
  keys($("sw"), (k) => {
    set(Math.max(0, Math.min(2, S.mode + k)));
    $("s" + S.mode).focus();
  });
  keys($("dial"), (k) => {
    toTab(ring[mod(ring.indexOf(S.tab) + k, 5)]);
    $("t" + S.tab).focus();
  });
  let g = null,
    skip = false;
  const D = $("dial"),
    dir = (e) => {
      const b = D.getBoundingClientRect();
      return (
        (Math.atan2(e.clientX - b.left - b.width / 2, b.bottom - e.clientY) *
          180) /
        Math.PI
      );
    };
  D.onpointerdown = (e) => {
    skip = false;
    if (e.target.closest("#push")) return;
    cancelAnimationFrame(raf);
    g = { a: dir(e), sum: 0, v: 0, t: e.timeStamp, tab: S.tab };
  };
  addEventListener("pointermove", (e) => {
    if (!g) return;
    const a = dir(e),
      d = mod(a - g.a + 180, 360) - 180;
    g.a = a;
    g.sum += d;
    g.v = 0.6 * g.v + (0.4 * d) / Math.max(1, e.timeStamp - g.t);
    g.t = e.timeStamp;
    if (Math.abs(g.sum) > 5 && !D.classList.contains("drag"))
      D.classList.add("drag");
    if (D.classList.contains("drag")) {
      turn(A + d);
      const t = ring[idx(A)];
      if (t != S.tab) {
        S.tab = t;
        buzz();
        draw();
      }
    }
  });
  const up = (e) => {
    if (!g) return;
    const from = g.tab,
      v = g.v,
      m = D.classList.contains("drag");
    g = null;
    D.classList.remove("drag");
    if (m) {
      skip = true;
      setTimeout(() => (skip = false), 50);
      toTab(e.type === "pointercancel" ? from : ring[idx(A + Math.max(-60, Math.min(60, v * 110)))]);
    } else toTab(S.tab);
  };
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
  let h = null;
  const W = $("sw");
  W.onpointerdown = (e) => (h = { x: e.clientX, m: S.mode, go: false });
  addEventListener("pointermove", (e) => {
    if (!h) return;
    const w = W.clientWidth / 3,
      p = Math.max(0, Math.min(2, h.m + (e.clientX - h.x) / w));
    if (Math.abs(e.clientX - h.x) > 5) {
      h.go = true;
      W.classList.add("drag");
    }
    if (h.go) {
      if (Math.round(p) != S.mode) set(Math.round(p));
      $("th").style.transform = `translateX(${p * 100}%)`;
    }
  });
  const rel = () => {
    if (!h) return;
    if (h.go) {
      skip = true;
      setTimeout(() => (skip = false), 50);
    }
    h = null;
    W.classList.remove("drag");
    draw();
  };
  addEventListener("pointerup", rel);
  addEventListener("pointercancel", rel);
  root.addEventListener(
    "click",
    (e) => {
      if (skip && e.target.closest("#dial,#sw")) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
  function chips() {
    const c = (k, v, t, on) =>
      `<button type="button" data-${k}="${v}" aria-pressed="${on}">${t}</button>`;
    const time = $("time").value,
      date = $("date").value || (time ? iso() : ""),
      planned = plannedDate(original, date, time),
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
        all().filter((x) => x.id !== ed.id),
        $("date").value || iso(),
      )
        .map((t) => c("time", t, t, $("time").value == t))
        .join("") + ($("time").value ? c("time", "", "지우기", false) : "");
    $("ranks").innerHTML = ["없음", "1순위", "2순위", "3순위"]
      .map((t, i) => c("rank", i, t, ed.rank == i))
      .join("");
    $("star").setAttribute("aria-pressed", ed.star);
    lengths();
  }
  function lengths() {
    $("lrow").hidden = !!ed.parentId;
    const auto = autoLength(ed, S.chk),
      choices = lengthChoices(ed, S.chk),
      own = ownLength || !choices.some((m) => pickedLength(m, ed.len, auto)),
      typed = $("ml")?.value,
      open = openSubtasks(ed, S.chk);
    const chip = (v, t, on) =>
      `<button type="button" data-len="${v}" aria-pressed="${on}">${t}</button>`;
    $("lch").innerHTML =
      choices
        .map((m) =>
          chip(
            m ?? "auto",
            m ? hm(m) : ed.sub.length && open ? `하위 ${open}개, ${hm(auto)}` : hm(auto),
            !own && pickedLength(m, ed.len, auto),
          ),
        )
        .join("") +
      chip("own", "직접", own) +
      (own
        ? `<input id="ml" type="number" inputmode="numeric" min="5" max="600" aria-label="걸리는 시간, 분">`
        : "");
    if (own) $("ml").value = typed ?? ed.len ?? auto;
  }
  let scheduleDay, events;
  async function suggest() {
    const date = $("date").value || iso();
    if (date === scheduleDay) return;
    scheduleDay = date;
    events = null;
    chips();
    if (!liveMode) {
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
  function toggle(id) {
    onMutation([]);
    S.chk = S.chk.includes(id) ? S.chk.filter((k) => k !== id) : [...S.chk, id];
    refresh();
  }
  function children() {
    const box = $("children");
    box.replaceChildren();
    lengths();
    if (original?.parentId) return;
    function move(i, j) {
      if (j < 0 || j >= ed.sub.length || i === j) return;
      ed.sub.splice(j, 0, ed.sub.splice(i, 1)[0]);
      children();
      box.children[j].firstChild.focus();
    }
    ed.sub.forEach((s, i) => {
      const line = document.createElement("div");
      line.className = "child";
      line.innerHTML =
        '<button type="button" class="handle" aria-label="순서 변경">☰</button><button type="button" class="ck" aria-label="체크"><i></i></button><input required aria-label="하위 할 일"><select aria-label="순위"><option value="0">없음</option><option>1</option><option>2</option><option>3</option></select><button type="button" aria-label="삭제">×</button>';
      const [handle, check, input, rank, remove] = line.children;
      input.value = s.t;
      rank.value = s.rank;
      input.oninput = () => (s.t = input.value);
      rank.onchange = () => (s.rank = +rank.value);
      check.disabled = !!ed.arc;
      check.setAttribute(
        "aria-pressed",
        s.id ? S.chk.includes(s.id) : !!s.checked,
      );
      check.onclick = () => {
        if (s.id) toggle(s.id);
        else s.checked = !s.checked;
        children();
      };
      remove.onclick = () => {
        ed.sub.splice(i, 1);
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
      ed.sub.push({ t: "", rank: 0, sub: [], key: crypto.randomUUID() });
      children();
      box.children[ed.sub.length - 1].querySelector("input").focus();
    };
    box.append(more);
  }
  function open(x, draft) {
    if (!writable()) return;
    if (x && x.id.startsWith("local-") && !draft)
      return say("추가 중이에요. 잠시만 기다려 주세요.");
    original = x;
    ownLength = false;
    $("ml")?.remove();
    $("title").setCustomValidity("");
    ed = structuredClone(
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
      $(id).value = ed[k] || "";
    children();
    scheduleDay = null;
    chips();
    suggest();
    $("dlg").showModal();
    $("title").focus();
  }
  $("form").onsubmit = (e) => {
    e.preventDefault();
    if (!writable()) return;
    const old = original,
      x = ed;
    for (const [id, k] of Object.entries({
      title: "t",
      date: "d",
      time: "time",
      dead: "dl",
      memo: "m",
    })) {
      const value = $(id).value;
      if (
        old &&
        ["m", "t"].includes(k) &&
        value ===
          String(old[k] || "").replace(/\r\n?|\n/g, k === "m" ? "\n" : "")
      )
        x[k] = old[k];
      else x[k] = value;
    }
    if (!x.t.trim() || x.sub.some((s) => !s.t.trim())) return;
    const typed = $("ml")?.valueAsNumber;
    if (typed !== undefined) x.len = Number.isFinite(typed) ? clampLength(typed) : null;
    x.len ??= null;
    x.d = plannedDate(old, x.d, x.time);
    if (x.time && !x.d) x.d = patch(old, x).due_date || "";
    if (!old) {
      last = attempt(last, patch(null, x));
      x.key = last.key;
      x.id = "local-" + x.key;
      x.createdAt = new Date().toISOString();
    }
    const index = old ? S.items.findIndex((z) => z.id === old.id) : -1;
    const list =
      index >= 0
        ? S.items
        : S.items.find((z) => z.sub.some((s) => s.id === old?.id))?.sub ||
          S.items;
    if (old && !list.some((z) => z.id === old.id)) {
      $("title").setCustomValidity(
        "목록이 바뀌었습니다. 내용을 복사한 뒤 다시 열어 주세요.",
      );
      $("title").reportValidity();
      return;
    }
    $("dlg").close();
    if (old) x.id = resolve(x.id);
    // The edit is queued behind a running replan and sends only its own changes,
    // so the planned time must still be saved first.
    onMutation(old ? [] : [x.id]);
    if (old) list[list.findIndex((z) => z.id === old.id)] = x;
    else list.unshift(x);
    refresh();
    let newId = null;
    const added = () => {
      aliases.set(x.id, newId);
      S.chk = S.chk.map((k) => (k === x.id ? newId : k));
      x.id = newId;
      if (last?.key === x.key) last = null;
    };
    enqueue(async () => {
      try {
        await save(old, x, send, (id) => (newId = id));
        if (!old) added();
        for (const s of x.sub)
          if (s.checked && !S.chk.includes(s.id)) S.chk.push(s.id);
        for (const s of x.sub) delete s.checked;
      } catch (error) {
        const i = list.indexOf(x);
        if (newId) {
          // The task itself was saved. Keep it with the subtasks that made it, and offer the rest again.
          added();
          const saved = { ...x, sub: x.sub.filter((s) => s.id) };
          if (i >= 0) list[i] = saved;
          say("하위 할 일을 다 넣지 못했어요", () => open(find(saved.id) || saved, x), "다시 열기", true);
          return refresh();
        }
        if (i >= 0) list.splice(i, 1, ...(old ? [old] : []));
        if (!old) S.chk = S.chk.filter((k) => k !== x.id);
        say(
          message(error.code),
          () => open(old ? find(old.id) || old : null, x),
          "다시 열기",
          true,
        );
      }
      refresh();
    });
  };
  $("add").onclick = () => open();
  $("x").onclick = () => $("dlg").close();
  $("star").onclick = () => {
    ed.star = !ed.star;
    chips();
  };
  $("done").onclick = () => {
    $("dlg").close();
    complete([ed.id]);
  };
  $("date").onchange =
    $("time").onchange =
    $("dead").onchange =
      () => {
        chips();
        suggest();
      };
  $("home").onclick = () => (S.tab ? toTab(0) : load());
  $("push").onclick = () => {
    buzz();
    complete(picked());
  };
  root.addEventListener("click", (e) => {
    const d = e.target.closest("button")?.dataset;
    if (!d) return;
    if (d.ov) {
      buzz();
      onReview();
    } else if (d.tab) toTab(+d.tab);
    else if (d.ck) {
      toggle(d.ck);
      root
        .querySelector('[data-ck="' + CSS.escape(d.ck) + '"]')
        ?.focus({ preventScroll: true });
    } else if (d.box != null) {
      S.box = !!d.box;
      draw();
    } else if (d.sg) {
      const g = +d.sg;
      S.groups = S.groups.includes(g) ? S.groups.filter((x) => x !== g) : [...S.groups, g];
      draw();
      root.querySelector(`[data-sg="${g}"]`).focus({ preventScroll: true });
    } else if (d.arc) archive(find(d.arc), !find(d.arc).arc);
    else if (d.ed) open(find(d.ed));
    else if (d.op) {
      S.open.push(d.op);
      draw();
    } else if (d.date != null) {
      $("date").value = d.date;
      chips();
      suggest();
    } else if (d.time != null) {
      $("time").value = d.time;
      chips();
    } else if (d.len) {
      ownLength = d.len === "own";
      if (!ownLength) {
        $("ml")?.remove();
        ed.len = d.len === "auto" ? null : +d.len;
      }
      lengths();
      if (ownLength) {
        $("ml").focus();
        $("ml").select();
      } else root.querySelector(`[data-len="${d.len}"]`)?.focus();
    } else if (d.rank) {
      ed.rank = +d.rank;
      chips();
    }
  });
  new ResizeObserver(() => turn(A)).observe(D);
  let today = iso();
  function midnight() {
    if (today !== iso()) {
      today = iso();
      refresh();
      if ($("dlg").open) {
        chips();
        suggest();
      }
    }
  }
  setInterval(midnight, 1000);
  document.addEventListener("visibilitychange", midnight);
  turn(0);
  refresh();
  // Without a date unless one is given.
  function addNoDate(title, date = "", len = null) {
    const clean = String(title || "").trim();
    if (!clean) return Promise.resolve({ ok: false, code: "INVALID_TITLE" });
    if (!writable()) return Promise.resolve({ ok: false, code: "BLOCKED" });
    const x = {
      t: clean,
      d: date,
      time: "",
      dl: "",
      m: "",
      rank: 0,
      star: false,
      sub: [],
      len,
    };
    const draft = attempt(null, patch(null, x));
    x.key = draft.key;
    x.id = "local-" + x.key;
    x.createdAt = new Date().toISOString();
    onMutation([x.id]);
    S.items.unshift(x);
    refresh();
    return new Promise((resolveDone) => {
      enqueue(async () => {
        try {
          const id = await save(null, x, send);
          aliases.set(x.id, id);
          x.id = id;
          refresh();
          resolveDone({ ok: true, id });
        } catch (error) {
          const i = S.items.indexOf(x);
          if (i >= 0) S.items.splice(i, 1);
          refresh();
          resolveDone({ ok: false, code: error?.code || "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" });
        }
      });
    });
  }
  function setDueDate(id, dueDate) {
    if (!writable()) return Promise.resolve({ ok: false, code: "BLOCKED" });
    const target = find(id);
    if (!target) return Promise.resolve({ ok: false, code: "NOT_FOUND" });
    onMutation([target.id]);
    const prevDate = target.d || "";
    target.d = dueDate || "";
    refresh();
    return new Promise((resolveDone) => {
      enqueue(async () => {
        const r = await send(target.id, "update", { due_date: dueDate || null });
        if (!r.ok) {
          target.d = prevDate;
          refresh();
          resolveDone({ ok: false, code: r.code });
        } else {
          resolveDone({ ok: true, prevDate });
        }
      });
    });
  }
  function completeWithResult(ids) {
    const none = (failed) => Object.assign(Promise.resolve({ done: [], failed, uncertain: false }), { undo() {} });
    if (!ids.length) return none([]);
    if (!writable()) return none([{ code: "BLOCKED" }]);
    const state = {};
    onMutation(ids);
    const checked = [...S.chk];
    const removed = [];
    for (const list of [S.items, ...S.items.map((x) => x.sub)]) {
      for (let i = list.length - 1; i >= 0; i--)
        if (ids.includes(list[i].id))
          removed.unshift({
            parent: S.items.find((p) => p.sub === list)?.id,
            i,
            x: list.splice(i, 1)[0],
          });
    }
    function restore(undo) {
      for (const { parent, i, x } of removed) {
        const list = parent ? find(parent)?.sub : S.items;
        if (!list) continue;
        x.id = resolve(x.id);
        if (undo)
          for (const item of [x, ...x.sub])
            if (checked.includes(item.id) && !S.chk.includes(item.id))
              S.chk.push(item.id);
        if (!undo && state.done.includes(x.id)) continue;
        if (!undo) x.sub = x.sub.filter((s) => !state.done.includes(s.id));
        if (!find(x.id)) list.splice(i, 0, x);
        if (!undo && checked.includes(x.id) && !S.chk.includes(x.id)) S.chk.push(x.id);
      }
      refresh();
    }
    function undo() {
      if (!writable()) return;
      state.undo = true;
      restore(true);
      if (state.finished)
        enqueue(async () => {
          state.failed = [];
          await reopen(state, send);
          if (state.failed.length) say(message(state.failed[0].code));
        });
    }
    refresh();
    const result = new Promise((resolveDone) => {
      enqueue(async () => {
        await push(ids.map(resolve), state, async (id, verb) => {
          const result = await send(id, verb);
          if (!liveMode && verb === "complete") {
            const row = removed.find((r) => r.x.id === id);
            result.completed_ids = [...(row?.x.sub || []).map((s) => s.id), id];
          }
          return result;
        });
        if (!state.undo) {
          S.chk = S.chk.filter((k) => !state.done.includes(k));
          restore(false);
        }
        const uncertain = state.failed.some(
          (f) => f?.code === "PROVIDER_WRITE_UNCERTAIN_NO_RETRY",
        );
        resolveDone({
          done: state.done || [],
          failed: state.failed || [],
          uncertain,
        });
      });
    });
    // Undo must work while Google is still answering.
    return Object.assign(result, { undo });
  }
  return {
    load,
    setEnergy(mode) {
      if (energy === mode && !showAll) return;
      energy = mode;
      showAll = false;
      drawSoft();
    },
    connectionChecked() { checkedConnection = true; notify(); },
    replan: {
      find, resolve, refresh, enqueue,
      listen(fn) { onMutation = fn; },
      touch: (ids) => onMutation(ids),
      // Takes a task off the screen while it is being deleted. The result puts it back.
      detach(id) {
        const x = find(id),
          i = S.items.indexOf(x);
        if (i < 0) return () => {};
        S.items.splice(i, 1);
        return () => {
          if (!find(x.id)) S.items.splice(i, 0, x);
        };
      },
      async read() {
        if (!liveMode) return S.items;
        const r = await api("/api/tasks", {timeoutMs:20000});
        if (!r.ok || !valid(r.data) || r.data.tasks.some(x => !Object.hasOwn(x, "durationMin"))) throw Error("tasks");
        return tree(r.data.tasks);
      },
      update(id, fields, verb = "update") {
        if (!liveMode && !connected()) return {ok:true,code:"TASK_UPDATED",task:{id,durationMin:find(id)?.len??null}};
        if (!connected() || !liveMode || navigator.onLine === false) return {code:"DISCONNECTED"};
        return send(id,verb,fields);
      },
    },
    complete,
    edit: (id, draft) => open(find(id), draft),
    onReview(fn) { onReview = fn; },
    showList(tab) {
      S.box = false;
      S.tab = tab;
      showAll = true;
      draw();
      turn(-ring.indexOf(tab) * 72);
    },
    getState,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    addNoDate,
    setDueDate,
    completeWithResult,
  };
}
