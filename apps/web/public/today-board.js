// The rest of the today tab: energy modes, the one card that suits the moment, the
// day's plan, the add button and closing the day. The now card draws what `card()` says.
import {
  ENERGY,
  REASONS,
  eventNow,
  fromServer,
  gapLine,
  gapTask,
  minutesLeft,
  moodLine,
  nowMinute,
  openTasks,
  pickSituation,
  rowTime,
  clock,
  todayRows,
  toServer,
  tomorrowRows,
} from "./today-model.js";
import { esc, todayKst } from "./now-model.js";
import { shift } from "./replan-model.js";
import { tone } from "./calendar-model.js";
import { SUGGEST_CARD, SUGGEST_DIALOG } from "./suggest-board.js";
import { realDate, setRestDays } from "./tasks-model.js";

export const TODAY_CARDS = `<div id="ctx" hidden><div><small id="cxs"></small><p id="cxt"></p><span id="cxn"></span><button type="button" id="cxl" class="tx" hidden>오늘은 건너뛰기</button></div><button type="button" id="cxb" class="pb"></button></div>
${SUGGEST_CARD}<section id="dayc" aria-labelledby="dyh"><div class="dh"><h3 id="dyh">오늘 일정</h3><button type="button" id="dya">전체 보기</button></div><div id="dyl"></div><div id="dyf" hidden><span></span><button type="button" class="tx">내일로 보내기</button></div></section>
<div id="fab"><div id="fbm" hidden><button type="button" class="pb sub" data-add="task">할 일</button><button type="button" class="pb sub" data-add="memo">메모</button></div><button type="button" id="fbb" class="pb" aria-label="추가" aria-expanded="false"><svg viewBox="0 0 10 10" width="24" height="24" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="M4 1h2v3h3v2H6v3H4V6H1V4h3z"/></svg></button></div>`;

export const TODAY_DIALOGS = `${SUGGEST_DIALOG}<dialog id="en" class="sheet" aria-labelledby="enh"><div class="hd"><h2 id="enh"></h2><button type="button" id="enx" aria-label="닫기">✕</button></div><p class="hint" id="enp"></p><div class="ch two2" id="enc"></div><form id="enf"><input id="eni" class="in" maxlength="60" autocomplete="off" placeholder="직접 적기" aria-label="이유 직접 적기"><button class="go" type="submit">바꾸기</button><button class="skip" type="button" id="ens">말 안 하고 바꾸기</button></form></dialog>
<dialog id="dn" class="sheet" aria-labelledby="dnh"><div class="hd"><h2 id="dnh"></h2><button type="button" id="dnx" aria-label="닫기">✕</button></div><p class="hint" id="dnp"></p><button class="go" type="button" id="dng">완료하기</button><button class="skip" type="button" id="dne">고치기</button></dialog>
<dialog id="cl" class="sheet" aria-labelledby="clh"><div class="hd"><h2 id="clh">오늘 마무리</h2><button type="button" id="clx" aria-label="닫기">✕</button></div><form id="clf"><label for="cla">내일 첫 행동</label><input id="cla" class="in" maxlength="200" autocomplete="off" placeholder="예: 요청받은 자료 확인하기"><label for="clb">오늘 해낸 일, 도움이 된 방법 (선택)</label><textarea id="clb" class="in" rows="2" maxlength="800"></textarea><label for="clm">오래 기억할 것 (선택)</label><input id="clm" class="in" maxlength="200" autocomplete="off" placeholder="기억에 남길 한 줄"><p class="hint" id="cle" role="status"></p><button class="go" type="submit">저장</button><button class="skip" type="button" id="clk">오늘은 건너뛰기</button></form></dialog>`;

export function mountToday({
  card: $c,
  overlay: $o,
  tasks,
  api,
  connected,
  nowFn,
  storage,
  say,
  buzz,
  render,
  view,
  overdue,
  start,
  bringForward,
  onEnergy,
  onNavigateCalendar,
  onNavigateMemo,
  onOpenEvent,
  eventNote,
  demoEvents,
}) {
  const today = () => todayKst(nowFn());
  const key = () => (connected() ? "sonseo.today.live.v1" : "sonseo.today.demo.v1");
  const blank = (day) => ({ day, mode: "normal", why: "", openedAt: nowFn(), closed: false, kept: false, snooze: 0, firstUsed: "", skipped: false });
  let note = null; // What this device remembers about the owner's day.
  let noteKey = "";
  let first = null; // The first action written down on an earlier day.
  let review = null;
  let events = [];
  let eventsFrom = "";
  let loadedDay = "";
  let reviewDay = "";
  let restDay = "";
  let seq = 0;
  let energySeq = 0;
  let sending = 0;
  let situation = null;
  let gap = null;
  let acts = null;

  function save() {
    try {
      storage?.setItem(noteKey, JSON.stringify(note));
    } catch {}
  }
  function read(name) {
    try {
      return JSON.parse(storage?.getItem(name) || "null");
    } catch {
      return null;
    }
  }
  // A new day starts out in the normal mode with nothing closed.
  function sync() {
    const day = today();
    if (note?.day === day && noteKey === key()) return;
    const moved = noteKey !== key();
    noteKey = key();
    const kept = read(noteKey);
    note = kept?.day === day ? { ...blank(day), ...kept } : blank(day);
    save();
    if (moved || loadedDay !== day) {
      first = null;
      review = null;
      if (moved) events = [];
    }
    onEnergy(note.mode);
  }

  const get = async (path) => {
    const r = await api(path, { timeoutMs: 20000 });
    return r?.ok && r.data?.ok ? r.data : null;
  };

  async function loadRestDays(day) {
    const days = [];
    for (let i = 1; i <= 7; i++) {
      const date = shift(day, -i);
      const d = await get(`/api/daily/today?date=${date}`);
      if (!d) return null;
      if (fromServer(d.cycle?.energy_mode) !== "rest") break;
      days.push(date);
    }
    return days;
  }

  async function load() {
    sync();
    if (!connected()) return;
    const run = ++seq;
    const energyRun = energySeq;
    const day = today();
    const [cycle, schedule, evening, rest] = await Promise.all([
      get(`/api/daily/today?date=${day}`),
      get(`/api/schedule?start=${day}&end=${shift(day, 2)}`),
      reviewDay !== day ? get(`/api/daily/evening?date=${day}`) : null,
      restDay !== day ? loadRestDays(day) : null,
    ]);
    if (run !== seq || day !== today()) return;
    sync();
    if (schedule && !schedule.degraded) {
      events = schedule.events || [];
      eventsFrom = day;
    }
    if (cycle) {
      if (energyRun === energySeq && !sending) {
        const mode = fromServer(cycle.cycle?.energy_mode);
        if (mode !== note.mode) {
          note.mode = mode;
          note.why = "";
          onEnergy(mode);
        }
      }
      const prev = cycle.previous_review_reference;
      const text = String(prev?.next_day_handoff_note || "").trim();
      first = text && !prev.already_skipped && !prev.already_imported ? { t: text, date: prev.kst_date } : null;
      loadedDay = day;
    }
    if (evening) {
      review = evening.review || null;
      reviewDay = day;
    }
    if (rest) {
      restDay = day;
      setRestDays(rest);
      tasks.replan.refresh();
    }
    save();
    render();
  }

  const list = () => (connected() ? (eventsFrom === today() ? events : []) : demoEvents());
  const state = () => tasks.getState();
  const firstAction = () => (first && note.firstUsed !== first.t ? first : null);
  const firstLabel = () => (first.date === shift(today(), -1) ? "어제 적어 둔 첫 행동" : "지난번에 적어 둔 첫 행동");
  // Until the server has answered, nothing says the day still needs closing.
  const reviewed = () =>
    note.skipped || (connected() && reviewDay !== note.day) || ["completed", "skipped"].includes(review?.status);
  const tomorrowStart = () => review?.next_day_handoff_note?.trim() || "";

  // ---- What the moment calls for ----
  function update({ greet, busy, done, chosen, ready }) {
    sync();
    const ms = nowFn();
    const now = nowMinute(ms);
    const s = state();
    const current = view()?.task?.id ?? null;
    const event = eventNow(list(), today(), now);
    gap = ready && !chosen ? gapTask({ ...s, events: list(), today: today(), now, except: current }) : null;
    situation = ready
      ? pickSituation({
          mode: note.mode,
          greet,
          busy,
          event,
          first: firstAction(),
          opened: (ms - note.openedAt) / 60_000,
          snoozed: note.snooze > ms,
          done,
          left: minutesLeft(ms),
          closed: note.closed,
          kept: note.kept,
          reviewed: reviewed(),
          late: overdue.count(),
          gap,
        })
      : null;
    drawContext(event);
    drawDay({ s, now, current, greet, busy });
  }

  function drawContext(event) {
    const cards = {
      event: () => [`지금 일정, ${clock(event.s)}~${clock(event.e)}`, event.t, "열기", eventNote(event.raw)],
      first: () => [firstLabel(), first.t, "시작하기"],
      closing: () => ["오늘 마무리", "내일 첫 행동 적어 두기", "적기"],
      late: () => [`못 한 일 ${overdue.count()}개`, "하나씩 보고 정하기", "고르기"],
      gap: () => [gapLine(gap), `${gap.task.t} ${gap.len}분`, "당겨 하기"],
    };
    const c = cards[situation]?.();
    $c("ctx").hidden = !c;
    if (!c) return;
    $c("cxs").textContent = c[0];
    $c("cxt").textContent = c[1];
    $c("cxb").textContent = c[2];
    $c("cxn").textContent = c[3] || "";
    $c("cxl").hidden = situation !== "closing";
    acts = situation === "event" ? { event } : null;
  }

  let rows = [];
  function drawDay({ s, now, current, greet, busy }) {
    const ahead = situation === "closing" || situation === "bed";
    const only = note.mode !== "normal";
    const args = { ...s, events: list(), today: today(), now };
    rows = ahead
      ? tomorrowRows(args)
      : todayRows({ ...args, except: greet || only || situation === "wake" ? null : current, tasks: !only });
    if (situation === "event") rows = rows.filter((r) => r.id !== acts.event.id);
    $c("dyh").textContent = ahead ? "내일 일정" : only ? "오늘 약속" : situation === "event" ? "다음 일정" : "오늘 일정";
    const html =
      rows
        .map(
          (r, i) =>
            `<button type="button" class="tr" data-row="${i}"><b>${rowTime(r)}</b><i class="${r.kind} ${tone(r)}"></i><span>${esc(r.t)}</span></button>`,
        )
        .join("") ||
      `<p class="empty">${ahead ? "내일은 아직 비어 있어요." : note.mode === "rest" ? "오늘은 약속도 없어요." : only ? "남은 약속이 없어요." : "남은 일정이 없어요."}</p>`;
    const box = $c("dyl");
    if (box.dataset.html !== html) {
      box.dataset.html = html;
      box.innerHTML = html;
    }
    $c("dayc").classList.toggle("few", !$c("ctx").hidden);
    const folded = note.mode === "low" && !busy ? openTasks(s, today()).filter((x) => x.id !== current) : [];
    $c("dyf").hidden = !folded.length;
    $c("dyf").firstChild.textContent = `할 일 ${folded.length}개는 접어 뒀어요`;
  }

  // What the now card shows instead of its usual task, or null.
  function card({ task, title, left, done }) {
    if (note.mode === "rest")
      return {
        plant: { stage: 0, title: "화분도 자고 있어요", text: moodLine("rest", note.why) },
        why: "휴식 중",
        big: "오늘은 쉬는 날",
        line: "할 일은 내일 다시 보여 줄게요",
        fin: ["고양이 보기", "cat"],
        other: ["다시 시작", () => ask("normal")],
      };
    if (note.mode === "low")
      return {
        plant: { title: "천천히 가요", text: moodLine("low", note.why) },
        ...(task
          ? { why: "딱 5분만", big: title, line: "하다가 멈춰도 괜찮아요", fin: ["5분만 하기", "five"], water: true }
          : {}),
        hate: ["오늘은 쉴래", () => ask("rest")],
      };
    if (situation === "wake")
      return {
        plant: { stage: 0, title: "새 하루예요", text: `약속 ${rows.filter((r) => r.kind === "plan").length}개, 할 일 ${left}개` },
        why: firstLabel(),
        big: first.t,
        line: "이것만 하면 오늘은 시작한 거예요",
        fin: ["실행하기", startFirst],
        water: true,
        other: ["10분 뒤에", snoozeFirst],
        hate: null,
      };
    if (situation === "bed")
      return {
        head: "오늘 끝",
        plant: { text: `오늘 ${done}개 해냈어요` },
        why: "잘 준비",
        big: left ? `${left}개는 내일로` : "오늘 다 했어요",
        line: tomorrowStart() ? `내일은 '${tomorrowStart()}'부터` : "내일 첫 행동을 적어 두면 시작이 쉬워요",
        fin: ["오늘 닫기", closeDay],
        other: ["그대로", keepDay],
        hate: [tomorrowStart() ? "첫 행동 바꾸기" : "첫 행동 적기", openClosing],
      };
    if (note.closed && !task)
      return {
        plant: { text: `오늘 ${done}개 해냈어요` },
        why: "",
        big: "오늘은 여기까지예요",
        line: tomorrowStart() ? `내일은 '${tomorrowStart()}'부터` : "남은 일은 내일 이어서 해요",
        fin: ["할 일 추가", "add"],
      };
    return null;
  }

  // ---- Energy ----
  let asked = "normal";
  function ask(mode) {
    if (mode === note.mode) return;
    asked = mode;
    $o("enh").textContent = mode === "normal" ? "기운이 좀 났어요?" : "오늘 어떤 날이에요?";
    $o("enp").textContent = `고르면 바로 ${ENERGY[mode]}${mode === "low" ? "" : "으"}로 바뀌어요.`;
    $o("enc").innerHTML = REASONS[mode].map((t) => `<button type="button" data-why="${t}">${t}</button>`).join("");
    $o("eni").value = "";
    $o("en").showModal();
  }
  // The reason stays on this device: it is about health and mood.
  async function setEnergy(mode, why = "") {
    $o("en").close();
    const before = { mode: note.mode, why: note.why };
    const day = note.day;
    const run = ++energySeq;
    Object.assign(note, { mode, why });
    save();
    onEnergy(mode);
    render();
    scrollTo(0, 0);
    if (!connected()) return;
    sending++;
    const r = await api("/api/daily/condition", {
      method: "POST",
      timeoutMs: 15000,
      body: JSON.stringify({ energy_mode: toServer(mode), date: day }),
    });
    sending--;
    if ((r?.ok && r.data?.ok) || run !== energySeq || note.day !== day) return;
    Object.assign(note, before);
    save();
    onEnergy(note.mode);
    say("저장하지 못해서 되돌렸어요. 연결을 확인해 주세요");
    render();
  }
  $o("enx").onclick = () => $o("en").close();
  $o("enc").onclick = (e) => {
    const b = e.target.closest("[data-why]");
    if (b) setEnergy(asked, b.dataset.why);
  };
  $o("enf").onsubmit = (e) => {
    e.preventDefault();
    setEnergy(asked, $o("eni").value.trim());
  };
  $o("ens").onclick = () => setEnergy(asked);

  // ---- The first action ----
  let starting = false;
  async function startFirst() {
    const target = firstAction();
    if (!target || starting) return;
    starting = true;
    const s = state();
    let id = openTasks(s, today()).find((x) => x.t.trim() === target.t)?.id;
    if (!id) {
      say("오늘 할 일에 넣고 있어요");
      const r = await tasks.addNoDate(target.t, today());
      if (r.ok) id = r.id;
    }
    starting = false;
    if (!id) return say("할 일로 넣지 못했어요. 다시 눌러 주세요");
    note.firstUsed = target.t;
    save();
    say("오늘 할 일에 넣고 시작했어요");
    start(id);
    if (!connected()) return;
    api("/api/daily/handoff/decision", {
      method: "POST",
      timeoutMs: 15000,
      body: JSON.stringify({ decision: "skip", date: note.day }),
    });
  }
  function snoozeFirst() {
    note.snooze = nowFn() + 600_000;
    save();
    say("10분 뒤에 여기에 다시 보여 줄게요");
    render();
  }

  // ---- Moving what is left to tomorrow ----
  let moving = false;
  async function toTomorrow(ids, text) {
    if (!ids.length || moving) return false;
    moving = true;
    const day = shift(today(), 1);
    const jobs = ids.map((id) => {
      const x = tasks.replan.find(id);
      return x && tasks.setDueDate(id, realDate(day, x.time)).then((r) => ({ ...r, id }));
    });
    const moved = (await Promise.all(jobs.filter(Boolean))).filter((r) => r.ok);
    moving = false;
    const missed = ids.length - moved.length;
    const undo = async () => {
      const back = await Promise.all(moved.map((r) => tasks.setDueDate(r.id, r.prevDate)));
      if (note.closed) {
        note.closed = false;
        save();
      }
      if (back.some((r) => !r.ok)) say("일부는 되돌리지 못했어요. 할 일에서 날짜를 확인해 주세요");
      render();
    };
    if (moved.length)
      say(missed ? `${moved.length}개를 옮기고 ${missed}개는 옮기지 못했어요` : text(moved.length), undo);
    else say("날짜를 옮기지 못했어요");
    return !missed;
  }
  async function closeDay() {
    const ids = openTasks(state(), today()).map((x) => x.id);
    if (ids.length && !(await toTomorrow(ids, (n) => `${n}개를 내일로 보내고 오늘을 닫았어요`))) return render();
    note.closed = true;
    save();
    if (!ids.length) say("오늘을 닫았어요");
    render();
  }
  function keepDay() {
    note.kept = true;
    save();
    say("오늘 일은 그대로 둘게요");
    render();
  }

  // ---- Closing the day ----
  function openClosing() {
    $o("cla").value = review?.next_day_handoff_note || "";
    $o("clb").value = review?.achievements_text || "";
    $o("clm").value = "";
    $o("cle").textContent = "";
    $o("cl").showModal();
  }
  async function sendReview(status) {
    const fields = {
      next_day_handoff_note: $o("cla").value.trim(),
      achievements_text: $o("clb").value.trim(),
      memory_candidate_text: $o("clm").value.trim(),
    };
    if (!connected()) {
      review = { status, ...(status === "completed" ? fields : {}) };
      return { ok: true };
    }
    const r = await api("/api/daily/evening/review", {
      method: "POST",
      timeoutMs: 20000,
      body: JSON.stringify({
        date: note.day,
        status,
        use_ai: false,
        ...(status === "completed" ? fields : {}),
        ...(fields.memory_candidate_text && status === "completed" ? {} : { memory_candidate_text: undefined }),
      }),
    });
    if (!r?.ok || !r.data?.ok) return { ok: false };
    if (r.data.safety_override) return { ok: false, text: r.data.guidance_text };
    review = r.data.review;
    return { ok: true };
  }
  async function skipReview() {
    note.skipped = true;
    save();
    render();
    if (!(await sendReview("skipped")).ok) say("이 기기에서만 건너뛰었어요");
    else say("오늘은 건너뛸게요");
  }
  let savingReview = false;
  $o("clf").onsubmit = async (e) => {
    e.preventDefault();
    if (savingReview) return;
    savingReview = true;
    $o("cle").textContent = "저장하고 있어요";
    const r = await sendReview("completed");
    savingReview = false;
    if (!r.ok) {
      $o("cle").textContent = r.text || "저장하지 못했어요. 적은 글은 그대로 있어요.";
      return;
    }
    $o("cl").close();
    say("적어 뒀어요. 내일 처음에 보여 줄게요");
    render();
  };
  $o("clk").onclick = () => {
    $o("cl").close();
    skipReview();
  };
  $o("clx").onclick = () => $o("cl").close();

  // ---- Taps ----
  $c("cxb").onclick = () => {
    buzz();
    if (situation === "event") return onOpenEvent(acts.event.raw);
    if (situation === "first") return startFirst();
    if (situation === "closing") return openClosing();
    if (situation === "late") return overdue.open();
    if (situation === "gap" && gap) bringForward(gap.task.id, today());
  };
  $c("cxl").onclick = skipReview;
  $c("dya").onclick = () => onNavigateCalendar();
  let picked = null;
  $c("dyl").onclick = (e) => {
    const r = rows[Number(e.target.closest("[data-row]")?.dataset.row)];
    if (!r) return;
    if (r.kind === "plan") return onOpenEvent(r.raw);
    picked = r.id;
    $o("dnh").textContent = r.t;
    $o("dnp").textContent = [r.s == null ? "시간 없음" : `${clock(r.s)}~${clock(r.e)}`, r.rank ? `${r.rank}순위` : ""].filter(Boolean).join(", ");
    $o("dn").showModal();
  };
  $o("dnx").onclick = () => $o("dn").close();
  $o("dng").onclick = () => {
    $o("dn").close();
    buzz();
    tasks.complete([picked]);
  };
  $o("dne").onclick = () => {
    $o("dn").close();
    tasks.edit(picked);
  };
  $c("dyf").lastChild.onclick = () => {
    const current = view()?.task?.id;
    toTomorrow(
      openTasks(state(), today()).filter((x) => x.id !== current).map((x) => x.id),
      (n) => `${n}개를 내일로 보냈어요`,
    );
  };
  const fab = (open) => {
    $c("fbm").hidden = !open;
    $c("fbb").setAttribute("aria-expanded", String(open));
  };
  $c("fbb").onclick = () => fab($c("fbm").hidden);
  $c("fbm").onclick = (e) => {
    const b = e.target.closest("[data-add]");
    if (!b) return;
    fab(false);
    if (b.dataset.add === "task") tasks.edit(null);
    else onNavigateMemo();
  };
  const outside = (e) => {
    if (!$c("fbm").hidden && !e.composedPath().includes($c("fab"))) fab(false);
  };
  document.addEventListener("pointerdown", outside);

  sync();
  return {
    load,
    update,
    card,
    ask,
    mode: () => (sync(), note.mode),
    events: list,
    // Only what the server has confirmed for today; null until then.
    known: () => ({
      mode: loadedDay === today() ? note.mode : null,
      events: eventsFrom === today() ? events : null,
    }),
    destroy: () => document.removeEventListener("pointerdown", outside),
  };
}
