import { hm, todayKst } from "./now-model.js";
import { targets } from "./overdue-model.js";
import { demoTasks } from "./tasks-demo.js";
import { esc, TASKS_HTML } from "./tasks-html.js";
import {
  autoLength, chain, clampLength, dates, day, dead, group as grp, iso, lengthChoices, md, off,
  openSubtasks, ownDay, patch, pickedLength, plannedDate, selected, slots, sorts, split,
  taskLength, tree
} from "./tasks-model.js";
import { attempt, message, push, queue, reopen, save, valid } from "./tasks-save.js";
import { lightTasks } from "./today-model.js";

export { esc } from "./tasks-html.js";
export { valid, message, attempt, queue, reopen, push, save } from "./tasks-save.js";

export function mountTasks(host, api, connected, publish, onComplete) {
  const root = host.attachShadow({ mode: "open" });
  const $ = (id) => root.getElementById(id);
  root.innerHTML = TASKS_HTML;
  const S = demoTasks();

  let ed;
  let original;
  let last;
  let ownLength = false;
  let blocked = false;
  let liveMode = false;
  let initialLoaded = false;
  let readId = 0;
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
