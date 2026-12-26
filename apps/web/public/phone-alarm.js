import { esc } from "./now-model.js";
import { getDayStart, getRestDays } from "./tasks-model.js";
import { shift } from "./replan-model.js";
import { planRows } from "./today-model.js";

// The alarms ring on the phone itself (apps/android). There the app opens this page
// with a `SonseoPhone` object; in every other browser nothing here is shown.
const LEVELS = {
  song: ["알람 노래", "화면 전체에 뜨고 1분 동안 울려요"],
  sound: ["알림음", "소리가 한 번 나요"],
  popup: ["팝업만", "소리 없이 떠요"],
  none: ["알림 없음", "아무것도 안 떠요"],
};
const WHEN = [
  [0, "제시간"],
  [10, "10분 전"],
  [30, "30분 전"],
];
const rankName = (rank) => (+rank ? rank + "순위" : "순위 없음");

// Events of the days read so far, in real time. The widget shows the one going on.
const eventTimes = (events, today) =>
  [0, 1, 2].flatMap((n) => {
    const day = shift(today, n);
    const from = Date.parse(day + "T00:00:00+09:00");
    return planRows(events, day)
      .filter((r) => !r.allDay && !r.raw.isFree)
      .map((r) => ({ t: r.t, s: from + r.s * 60_000, e: from + r.e * 60_000 }));
  });

// What the phone needs to ring and to draw its widget on its own, in the shape the
// server answers with. In `extra`, null stands for what this page has not read yet:
// the phone then keeps what it knows.
export function phoneView({ items, chk }, timer, plant, today, extra = {}) {
  const { run = null, aft = null, play = null, last = null } = timer;
  const { pass = [], done = null, mode = null, events = null, seen = null } = extra;
  return {
    today,
    dayStart: getDayStart(),
    rest: getRestDays(),
    pass,
    done,
    mode,
    events: events && eventTimes(events, today),
    seen,
    tasks: items
      .filter((x) => !x.arc)
      .map((x) => ({
        id: x.id,
        title: x.t,
        dueDate: x.d || "unscheduled",
        dueTime: x.time || null,
        deadline: x.dl || null,
        rank: x.rank,
        starred: x.star,
      })),
    checked: chk,
    timer: { run, aft: aft && { end: aft.end }, play, last },
    plant,
    until: Date.parse(today + "T00:00:00+09:00") + 86_400_000 + getDayStart() * 60_000,
  };
}

export function mountPhoneAlarm({ phone = globalThis.SonseoPhone, overlay, line, say, buzz, render, act }) {
  if (!phone) return { sync: () => false, on: false };
  const pane = overlay("as"),
    body = overlay("asb");
  let step = null;
  let sent = "";
  const state = () => JSON.parse(phone.state());

  const rh = (to, a) =>
    `<div class="nt"><button class="home" type="button" data-r="${a}">${to}</button><span></span></div>`;
  const row = (a, text, value = "", cls = "", off = false) =>
    `<button type="button" class="ar ${cls}" data-r="${a}"${off ? " disabled" : ""}><span>${text}</span>${value}</button>`;
  const pick = (a, text, on) =>
    `<button type="button" class="pk" role="radio" data-r="${a}" aria-checked="${on}"><i></i><b>${text}</b></button>`;
  const button = (a, text, cls = "sb", off = false) =>
    `<button type="button" class="ab ${cls}" data-r="${a}"${off ? " disabled" : ""}>${text}</button>`;
  const small = (level) =>
    `<small class="${{ song: "s", none: "o" }[level] || ""}">${LEVELS[level][0]}</small>`;

  const VIEW = {
    set(A) {
      const off = !A.on;
      return (
        rh("상태", "close") +
        `<h3 tabindex="-1">알림</h3>` +
        (!A.allowed ? row("go:block", "폰에서 알림이 꺼져 있어요", "", "wn2") : "") +
        (A.allowed && !A.full && Object.values(A.levels).includes("song")
          ? row("full", "잠긴 화면에 크게 띄우는 권한이 꺼져 있어요", "", "wn2")
          : "") +
        `<button type="button" class="ar n sw2" role="switch" aria-checked="${A.on}" data-r="on"><span>할 일 시간에 알리기</span><i class="tg"></i></button>` +
        "<h4>순위마다 다르게</h4>" +
        [1, 2, 3, 0]
          .map((k, i) => row("go:rank:" + k, rankName(k), small(A.levels[k]), i ? "" : "n", off))
          .join("") +
        `<div style="height:20px"></div>` +
        row("go:when", "울리는 때", `<small>${WHEN.find(([m]) => m === A.before)[1]}</small>`, "n", off) +
        `<p class="inf">할 일마다 한 번만 알려요. 알람 노래를 못 들으면 10분 뒤 한 번만 더 울려요.<br>이미 끝냈거나 하고 있는 일은 울리지 않아요.<br>휴식 모드인 날은 모두 소리 없는 팝업으로만 떠요.</p>` +
        `<div class="en">${button("test", "알림 한번 보내 보기", "sb", off)}</div>`
      );
    },
    rank(A, k) {
      const v = A.levels[k];
      return (
        rh("알림", "go:set") +
        `<h3 tabindex="-1">${rankName(k)}</h3><div role="radiogroup" aria-label="알리는 방법" style="margin-top:12px">` +
        Object.entries(LEVELS)
          .map(
            ([l, [name, how]]) =>
              `<button type="button" class="pk a4" role="radio" aria-checked="${v === l}" data-r="lv:${k}:${l}"><i></i><div><b>${name}</b><span>${how}</span></div></button>`,
          )
          .join("") +
        "</div>" +
        (v === "song"
          ? `<div style="height:18px"></div>` +
            row("go:song:" + k, "노래", `<small>${A.own ? esc(A.song || "폰에 있는 노래") : "폰 기본 알람"}</small>`, "n")
          : "") +
        (v === "song" || v === "sound"
          ? `<div class="en">${button("hear:" + v, A.hearing ? "그만 듣기" : "미리 듣기")}</div>`
          : "")
      );
    },
    song(A, k) {
      return (
        rh(rankName(k), "go:rank:" + k) +
        `<h3 tabindex="-1">노래</h3><div role="radiogroup" aria-label="노래" style="margin-top:12px">` +
        pick("own:0", "폰 기본 알람", !A.own) +
        pick("own:1", "폰에 있는 노래", A.own) +
        "</div>" +
        (A.own
          ? row("choose", "고른 노래", `<small>${esc(A.song || "이름 없는 노래")}</small>`, "n")
          : "")
      );
    },
    when(A) {
      return (
        rh("알림", "go:set") +
        `<h3 tabindex="-1">울리는 때</h3><div role="radiogroup" aria-label="울리는 때" style="margin-top:12px">` +
        WHEN.map(([m, t]) => pick("wh:" + m, t, A.before === m)).join("") +
        "</div>"
      );
    },
    block() {
      return (
        rh("알림", "go:set") +
        `<h3 tabindex="-1">폰에서 알림이<br>꺼져 있어요</h3><p class="inf" style="font-size:16px;margin-top:6px">폰 설정에서 켜면 다시 울려요.</p><ol class="stp"><li>앱 아이콘을 길게 눌러요</li><li>앱 정보를 눌러요</li><li>알림을 켜요</li></ol><div class="en">${button("check", "다시 확인하기", "pr")}</div>`
      );
    },
  };

  function draw(focus) {
    const A = state();
    const [name, k] = step.split(":");
    pane.hidden = false;
    body.innerHTML = VIEW[name](A, k);
    if (focus === "h3") pane.scrollTop = 0;
    if (focus) body.querySelector(focus)?.focus({ preventScroll: true });
  }
  function show(next) {
    step = next;
    draw("h3");
    render();
  }
  function close() {
    phone.hush();
    step = null;
    pane.hidden = true;
    body.replaceChildren();
    render();
    entry?.querySelector("button")?.focus();
  }
  function change(next) {
    const { on, levels, before, own } = { ...state(), ...next };
    phone.save(JSON.stringify({ on, levels, before, own }));
  }

  body.onclick = (e) => {
    const b = e.target.closest("[data-r]");
    if (!b) return;
    buzz();
    const [a, v, w] = b.dataset.r.split(":");
    const stay = () => draw(`[data-r="${b.dataset.r}"]`);
    if (a !== "hear") phone.hush();
    const A = state();
    switch (a) {
      case "close":
        return close();
      case "go":
        return show(w === undefined ? v : v + ":" + w);
      case "on":
        change({ on: !A.on });
        return stay();
      case "lv":
        change({ levels: { ...A.levels, [v]: w } });
        return stay();
      case "wh":
        change({ before: +v });
        return stay();
      case "own":
        if (v === "1" && !A.picked) return phone.pickSong();
        change({ own: v === "1" });
        return stay();
      case "choose":
        return phone.pickSong();
      case "hear":
        return A.hearing ? phone.hush() : phone.hear(v);
      case "full":
        return phone.allowFull();
      case "test":
        return A.allowed ? phone.test() : show("block");
      case "check":
        if (!A.allowed) return say("아직 꺼져 있어요");
        show("set");
        return say("이제 알림이 울려요");
    }
  };

  const entry = document.getElementById("alarmSection");
  function status() {
    if (!entry) return;
    entry.hidden = false;
    const A = state();
    entry.querySelector("small").textContent = !A.on
      ? "끔"
      : A.allowed
        ? "켬"
        : A.asked
          ? "폰에서 꺼짐"
          : "켜기 전";
  }
  if (entry) entry.onclick = () => show("set");

  let asking = false;
  line.querySelector("button").onclick = () => {
    buzz();
    asking = true;
    phone.ask();
  };

  function news() {
    const A = state();
    if (asking && A.asked) {
      asking = false;
      say(A.allowed ? "할 일 시간에 알려 줄게요" : "상태 탭에서 다시 켤 수 있어요");
    }
    if (step) {
      const at = body.getRootNode().activeElement?.dataset?.r;
      draw(at ? `[data-r="${at}"]` : "");
    }
    const action = phone.take();
    if (action) act(JSON.parse(action));
    render();
  }
  window.addEventListener("sonseo-phone", news);
  queueMicrotask(news);

  return {
    on: true,
    close() {
      if (step) close();
    },
    // `view` is null until the real tasks are loaded, so an empty list never clears the alarms.
    sync(view, calm) {
      const A = state();
      line.hidden = !calm || !A.on || A.allowed || A.asked;
      status();
      const text = view && JSON.stringify(view);
      if (text && text !== sent) {
        sent = text;
        phone.push(text);
      }
      return !!step;
    },
  };
}
