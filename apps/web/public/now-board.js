import { mountOverdue } from "./overdue-board.js";
import { moment } from "./overdue-model.js";
import { mountPhoneAlarm, phoneView } from "./phone-alarm.js";
import { mountPhoneUpdate } from "./phone-update.js";
import { mountReplan } from "./replan-board.js";
import { getDayStart, group, off, realDate, setDayStart, setFinishedSteps } from "./tasks-model.js";
import { WANTS, wantOf, wantSvg, artLabel, artNames, artOf, lightRing, plantImage, ringSvg } from "./pixel-ui.js";
import * as PX from "./pixel-plants.js";
import { isNight, mountSky } from "./sky.js";
import { mountSuggest } from "./suggest-board.js";
import { TODAY_CARDS, TODAY_DIALOGS, mountToday } from "./today-board.js";
import {
  CAT_VIDEOS,
  DEFAULT_PLAN,
  DEFAULT_REWARD,
  MAX_WISHES,
  PLANS,
  POSTPONE_LIMIT,
  REFRESH_ITEMS,
  WHY,
  addMinutesHHMM,
  buildDoneEvent,
  buildPostponeEvent,
  buildReasonEvent,
  buildSpendEvent,
  cleanWishes,
  computeRewardsForCompletion,
  dayPlantData,
  dueText,
  esc,
  formatHeaderDate,
  gardenQueryFrom,
  hm,
  learnWant,
  liveTasks,
  makeStatePatch,
  mmss,
  nextVideoIndex,
  nowKstHHMM,
  parseYoutubeMessage,
  pendingDelta,
  pickCurrent,
  pickQueue,
  pickWish,
  firstStep,
  splitPrompt,
  cleanFirst,
  putFirst,
  planLabel,
  plantText,
  pruneTimerMaps,
  safeHttpUrls,
  stripHttpUrls,
  tidy,
  timerFinished,
  pauseRun,
  resumeRun,
  runElapsedMs,
  timed,
  timerRemainingMs,
  todayKst,
  runsToday,
  todayTopTasks,
  youtubeEmbedUrl,
} from "./now-model.js";

const icon = (name, w, h = w) => `<img src="/assets/icons/${name}.svg" width="${w}" height="${h}" alt="" />`;
const SMALL_RING = { dots: 28, dot: 16 };
const ICON_SVG = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const CAT_SVG = ICON_SVG(
  '<path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7 1.39-.58 4.72.23 6.5 2.23A9.04 9.04 0 0 1 12 5Z"/><path d="M8 14v.5M16 14v.5M11.25 16.25h1.5L12 17z"/>',
);

function paintCanvas(canvas, grid, at = 0, top = 0) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  for (let i = 0; i < grid.d.length; i++) {
    const k = grid.d[i];
    if (!k) continue;
    ctx.fillStyle = PX.C[k];
    ctx.fillRect(at + (i % grid.w), top + Math.floor(i / grid.w), 1, 1);
  }
}

export function mountNow({
  cardHost,
  overlayHost,
  tasks,
  api: rawApi,
  connected: isConnected,
  onNavigateChat = () => {},
  onNavigateToday = () => {},
  onNavigateTasks = () => {},
  onNavigateRecovery = () => {},
  onNavigateCalendar = () => {},
  onNavigateMemo = () => {},
  onOpenWeather = () => {},
  suggestAi = () => false,
  onOpenEvent = () => {},
  onEnergy = () => {},
  eventNote = () => "",
  demoEvents = () => [],
  onFiveEnd = () => {},
  onDayStart = () => {},
  lockBackground = (locked) => {
    const shell = document.querySelector(".app-shell");
    if (shell) shell.inert = locked;
    document.documentElement.style.overflow = locked ? "hidden" : "";
  },
  nowFn = () => Date.now(),
  storage = (() => { try { return globalThis.localStorage; } catch { return null; } })(),
  uuid = () => crypto.randomUUID(),
}) {
  // Once live, a lost connection must not fall back to demo records.
  let live = false;
  const connected = () => (live = live || Boolean(isConnected()));
  // apiFetch rejects on network errors and timeouts; treat those as "no answer".
  const api = async (path, opts) => {
    try {
      return await rawApi(path, opts);
    } catch {
      return { ok: false, status: 0, data: {} };
    }
  };

  const cardRoot = cardHost.attachShadow({ mode: "open" });
  const ovRoot = overlayHost.attachShadow({ mode: "open" });
  const $c = (id) => cardRoot.getElementById(id);
  const $o = (id) => ovRoot.getElementById(id);

  cardRoot.innerHTML = `<link rel="stylesheet" href="/now.css">
<section id="now" aria-label="지금 할 일">
  <div id="win" aria-hidden="true"><div><canvas id="sky" width="192" height="344"></canvas><i id="frm"></i></div><u id="shd"></u></div>
  <div class="nt"><h2 id="nh">지금</h2><span id="ndw">
    <button type="button" id="wth" aria-label="날씨 보기"><img id="wti" src="/assets/icons/sun.svg" width="20" height="20" alt="" /></button>
    <span id="nd"></span>
    <button type="button" id="openChat" aria-label="대화 열기">
      <img src="/assets/icons/cat.svg" width="22" height="22" alt="" />
    </button>
  </span></div>
  <button id="pl" type="button" aria-label="오늘의 식물, 정원 보기">
    <img id="pli" src="/assets/icons/plant-1.svg" width="60" height="75" alt="" />
    <span><span id="plg">오늘 식물</span><b id="plt"></b><span id="pls"></span></span>
  </button>
  <p id="why"></p>
  <div class="bw">
    <button id="big" type="button"></button>
    <div class="rg xs" id="pr" role="timer" aria-label="남은 노는 시간" hidden>
      <div id="parc">${ringSvg(SMALL_RING)}</div>
      <b id="pt"></b>
    </div>
  </div>
  <p id="sub"></p>
  <div class="gain" id="g1"></div>
  <div class="nb"><button id="fin" type="button"><img id="fic" src="/assets/icons/can.svg" width="86" height="36" alt="" /><span id="fit">실행하기</span></button><button id="other" type="button" hidden>다른 일</button></div>
  <div class="low"><button id="hate" type="button" hidden>하기 싫어</button><button id="bank" type="button" hidden></button></div>
  <div id="til" hidden>
  <button type="button" data-go="0"><svg viewBox="0 0 20 20" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path d="M5 3.75H2.5V6.25H5zM17.5 3.75H7.5V6.25H17.5zM5 8.75H2.5V11.25H5zM17.5 8.75H7.5V11.25H17.5zM5 13.75H2.5V16.25H5zM17.5 13.75H7.5V16.25H17.5z"/></svg><span id="ti0"></span></button>
  <button type="button" data-go="3"><svg viewBox="0 0 8 8" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path d="M1 0h1v1h-1zM2 0h1v1h-1zM3 0h1v1h-1zM4 0h1v1h-1zM5 0h1v1h-1zM6 0h1v1h-1zM0 1h1v1h-1zM7 1h1v1h-1zM0 2h1v1h-1zM3 2h1v1h-1zM7 2h1v1h-1zM0 3h1v1h-1zM3 3h1v1h-1zM7 3h1v1h-1zM0 4h1v1h-1zM3 4h1v1h-1zM4 4h1v1h-1zM5 4h1v1h-1zM7 4h1v1h-1zM0 5h1v1h-1zM7 5h1v1h-1zM0 6h1v1h-1zM7 6h1v1h-1zM1 7h1v1h-1zM2 7h1v1h-1zM3 7h1v1h-1zM4 7h1v1h-1zM5 7h1v1h-1zM6 7h1v1h-1z"/></svg><span id="ti3"></span></button>
</div></section><div id="upl" role="status" hidden><span></span><button type="button"></button></div><div id="alr" hidden><span>제시간에 알려 줄까요?</span><button type="button">알림 켜기</button></div><div id="rps" hidden><span id="rpt"></span><button type="button" id="rpb"></button></div>${TODAY_CARDS}`;

  ovRoot.innerHTML = `<link rel="stylesheet" href="/now.css">
<section id="foc" aria-label="하는 중" hidden><div class="fi">
  <div class="nt"><button class="home" id="h1" type="button">처음으로</button><span id="ft"></span></div>
  <div id="tmr" role="timer" aria-label="남은 시간" hidden>
    <div id="arc"></div>
    <img data-plant id="tpl" src="/assets/icons/plant-1.svg" width="60" height="75" alt="" />
    <b id="left"></b>
    <button type="button" class="psb pb sub" id="ps1"></button>
    <small id="cap"></small>
  </div>
  <p id="kit" hidden>${icon("kit", 34, 30)}5분 응급키트</p>
  <p id="pln" hidden><span id="plw"></span><button id="plb" class="pb sub" type="button">바꾸기</button><button type="button" class="psb pb sub" id="ps2"></button></p>
  <p id="back" role="status" hidden>하던 일이 여기 있어요. 이어서 하면 돼요.</p>
  <p id="fw"></p>
  <p id="fb" tabindex="-1"></p>
  <p id="five" class="ec" role="status" hidden>${icon("pill", 24, 26)}<span id="fvt"></span></p>
  <div id="g2"></div>
  <p id="fm"></p>
  <div id="fl"></div>
  <form id="jot"><label for="ji">딴생각이 나면 적어 두고 돌아오기</label><div><input id="ji" maxlength="160" autocomplete="off" placeholder="예: 충전기 주문"><button type="submit" class="pb sub">할 일로</button><button id="jw" type="button" class="pb sub">아이디어로</button></div><p id="js" role="status"></p></form>
  <button id="fin2" type="button" hidden>${icon("trophy", 40, 36)}<span id="f2t">내가 해냄</span></button>
  <div class="nb"><button id="more" type="button" hidden>5분 더 하기</button><button id="fd" type="button"><img id="fdi" src="/assets/icons/flower.svg" width="38" height="38" alt="" /><span id="fdt">완료</span></button><button id="fs" type="button" class="pb sub">그만하기</button></div>
</div></section>
<section id="won" aria-label="얻은 시간" hidden><div class="fi">
  <div class="nt"><button class="home" id="h2" type="button">처음으로</button><span>해냈어요</span></div>
  <div id="wsc" aria-hidden="true"><img data-plant src="/assets/icons/plant-1.svg" width="118" height="147" alt="" /><i id="wsa"></i>${icon("heart", 36, 36)}</div>
  <p id="wa"></p>
  <p id="wb" tabindex="-1"></p>
  <p id="wc"></p>
  <div class="nb"><button id="wy" type="button">지금 쓰기</button><button id="wk" type="button" class="pb sub">모아 두기</button></div>
  <button id="wu" type="button">완료 되돌리기</button>
</div></section>
<section id="aft" aria-label="타이머가 끝난 뒤" hidden><div class="fi" id="ab"></div></section>
<dialog id="tim" aria-labelledby="timh"><div class="hd"><h2 id="timh">얼마나 할까요?</h2><button type="button" id="timx" aria-label="닫기">✕</button></div><div id="tl" role="radiogroup" aria-labelledby="timh"></div><form class="ask" id="own" hidden><div class="two"><div><label for="ow">몇 분 할까요?</label><input id="ow" type="number" inputmode="numeric" min="1" max="180" required></div><div><label for="or">몇 분 쉴까요?</label><input id="or" type="number" inputmode="numeric" min="1" max="60" required></div></div><button class="go" type="submit">이 시간으로 하기</button></form></dialog>
<dialog id="no" aria-labelledby="noh"><div id="ok" aria-hidden="true"><span id="okt">괜찮아!</span><img data-plant src="/assets/icons/plant-1.svg" width="84" height="105" alt="" /></div><div class="hd"><h2>${icon("cloud", 34, 28)}<span id="noh">하기 싫어</span></h2><button type="button" id="nox" aria-label="닫기">✕</button></div>
  <div id="pick">
    <button class="w3" type="button" id="lazy"><i>${icon("drop", 40)}</i><b>그냥 귀찮아</b><span>5분 응급처방, 5분만 하고 그만해도 돼요</span></button>
    <button class="w3" type="button" id="how1"><i>${icon("plant-3", 40)}</i><b>뭐부터 할지 모르겠어</b><span>작은 첫 행동 하나만 알려 줘요</span></button>
    <button class="w3" type="button" id="want"><i>${icon("cake", 40)}</i><b>다른 게 하고 싶어</b><span>끝내고 놀 시간을 걸어 둬요</span></button>
    <button class="w3" type="button" id="skip"><i>${icon("sleep", 40)}</i><b>오늘은 안 할래</b><span id="skn"></span></button>
    <button class="again" type="button" id="again">자꾸 막힌다면 <b>다시 시작하기</b></button>
  </div>
  <form class="ask" id="fsp" hidden>
    <p class="fq" id="fsq"></p>
    <div id="fsv"><b id="fsa" tabindex="-1"></b></div>
    <p id="fsr" tabindex="0" aria-label="AI에게 줄 프롬프트" hidden></p><p id="fsh" role="status"></p>
    <div id="fse" hidden><label for="fsi">딱 하나, 바로 할 수 있는 것</label><input id="fsi" maxlength="40" autocomplete="off"><small>다음에도 이 할 일에는 이걸 보여 줘요.</small></div>
    <button class="go" id="fsg">이것만 하기</button>
    <div id="fst"><button class="go sub" type="button" id="fsm">AI에게 부탁하기</button><button class="go sub" type="button" id="fsc">내가 정하기</button></div>
    <button class="skip" type="button" id="fsb">이전으로</button>
  </form>
  <form class="ask" id="nof" hidden>
    <label for="wt">지금 하고 싶은 건 뭐예요?</label><input id="wt" maxlength="40" autocomplete="off" placeholder="예: 스듀"><div class="ch" id="wca"></div><div class="ch" id="wch"></div>
    <span class="q">끝내면 얼마나 할까요?</span><div class="ch" id="wmh"></div>
    <button class="go" id="nog" type="submit"></button><button class="skip" type="button" id="prev">이전으로</button>
  </form>
</dialog>
<dialog id="cnt" aria-label="마음 가다듬기"><img data-plant src="/assets/icons/plant-1.svg" width="100" height="125" alt="" /><p id="cq">딴거 생각하지 말고<br>이것만 하자</p><div id="cn" role="timer"></div><p id="cw"></p><p id="cdr" aria-hidden="true">${icon("drop", 38).repeat(3)}</p><button id="cx" type="button">취소</button></dialog>
<dialog id="use" aria-labelledby="ush"><form class="ask" id="usf"><div class="hd"><h2 id="ush">모은 시간</h2><button type="button" id="usx" aria-label="닫기">✕</button></div>
  <label for="ut">뭐 하면서 쓸까요?</label><input id="ut" maxlength="40" autocomplete="off" placeholder="예: 스듀"><div class="ch" id="uch"></div>
  <span class="q">얼마나 쓸까요?</span><div class="ch" id="umh"></div><button class="go" id="usg" type="submit"></button>
</form></dialog>
<dialog id="gar" aria-labelledby="gh"></dialog>
<dialog id="wis" aria-labelledby="wih"><form class="pg" id="wif"><button class="home" id="h5" type="button">처음으로</button><h2 id="wih" style="margin-top:14px">잊지 말아야 할 본질</h2><p class="ld">할 일마다 내용에 맞는 문구가 보여요.<br>한 번만 적어 두면 돼요.</p><div id="wl"></div><p class="tip"><b>이렇게 골라요</b>할 일 제목에 '기출'이 있으면 '기출'을 적어 둔 문구가 나와요. 맞는 단어가 없으면 문구를 비워 둬요.</p><button class="go" id="wis2" type="submit">저장</button></form></dialog>
<section id="rp" data-no-swipe="true" aria-label="오늘 다시 짜기" hidden><div class="fi" id="rb"></div></section>
<section id="as" data-no-swipe="true" aria-label="할 일 알림" hidden><div class="fi" id="asb"></div></section>
<section id="ov" data-no-swipe="true" aria-label="밀린 일 하나씩 고르기" hidden><div class="fi" id="ob"></div></section>
${TODAY_DIALOGS}<div id="toast" role="status" hidden><span></span><button type="button">되돌리기</button></div>`;

  const storageKey = () =>
    connected() ? "sonseo.now.live.v1" : "sonseo.now.demo.v1";

  function readLocal(key, fallback) {
    try {
      const raw = storage?.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function writeLocal(key, val) {
    try {
      storage?.setItem(key, JSON.stringify(val));
    } catch {}
  }

  let serverAvailable = true;
  let countedDay = ""; // The day whose finished count the server has told.
  let serverVersion = 0;
  let serverBank = 0;
  let serverPostponed = 0;
  let serverDoneToday = 0;
  let readSeq = 0;
  let stateWriteSeq = 0;
  let flushing = false;
  const sentEvents = new Map();
  let flushTimer = null;
  let weather = "";
  let currentKey = "";
  let currentView = null;
  let afterKey = "";
  let afterSig = "";
  let plantKey = "";
  let plantFile = "/assets/icons/plant-1.svg";
  // The phone notice carries the plant as a picture, so it is also painted off screen.
  const plantCanvas = Object.assign(document.createElement("canvas"), { width: 32, height: 42 });
  // What the today tab puts on the card in place of the usual task.
  let instead = null;
  // The cat video of a rest day. It belongs to no task and is not stored.
  let lounge = null;
  let awayAt = 0;
  // When the app was last opened, while the greeting for a long absence is due.
  let lastSeen = null;
  let visitDay = "";
  let visitSeq = 0;
  let countdownTimer = null;
  let toastTimer = null;
  let toastUndo = null;
  let wantMin = 30;
  let useMin = 30;
  let pass = [];
  let audioCtx = null;
  let wonJob = null;
  let postponing = false;
  let ideaDraft = null;
  let shownDay = todayKst(nowFn());
  let countCancel = null;
  let videoActive = false;
  let videoFailed = false;
  let videoTried = new Set();
  let videoIframe = null;
  let videoListenTimer = null;
  let videoStatusText = "영상이 끝나면 여기서 멈춰요.";
  let wishDraft = [];
  let wishBase = [];

  const defaultLocal = () => ({
    plan: { ...DEFAULT_PLAN },
    wishes: [],
    firsts: [],
    wants: [],
    rewards: {},
    timer: {
      run: null,
      rem: null,
      aft: null,
      play: null,
      won: null,
      peek: false,
      last: null,
      ms: {},
      steps: {},
    },
    outbox: [],
    dayStart: 0,
    demoBank: 0,
    demoPostponed: 0,
    demoDone: 0,
    demoDay: todayKst(nowFn()),
  });

  let loadedKey = storageKey();
  let L = loadLocalState();
  let serverDayStart = L.dayStart;
  let savesDayStart = true;
  serverVersion = L.version || 0;

  function syncStorageKey() {
    if (loadedKey === storageKey()) return;
    const before = getDayStart();
    loadedKey = storageKey();
    L = loadLocalState();
    serverDayStart = L.dayStart;
    if (before !== getDayStart()) dayStartChanged();
    serverVersion = L.version || 0;
    pass = [];
    wonJob = null;
  }

  function loadLocalState() {
    const raw = readLocal(storageKey(), null);
    const base = defaultLocal();
    setDayStart(raw?.dayStart);
    if (!raw || typeof raw !== "object") return base;
    const today = todayKst(nowFn());
    const merged = {
      ...base,
      ...raw,
      plan: raw.plan && typeof raw.plan === "object" ? raw.plan : base.plan,
      firsts: Array.isArray(raw.firsts) ? raw.firsts : [],
      wishes: Array.isArray(raw.wishes) ? raw.wishes : [],
      wants: Array.isArray(raw.wants) ? raw.wants : [],
      rewards: raw.rewards && typeof raw.rewards === "object" ? raw.rewards : {},
      timer:
        raw.timer && typeof raw.timer === "object"
          ? { ...base.timer, ...raw.timer, won: null }
          : base.timer,
      outbox: Array.isArray(raw.outbox) ? raw.outbox : [],
      dayStart: getDayStart(),
      version: Math.max(0, Math.floor(Number(raw.version) || 0)),
    };
    if (!connected() && merged.demoDay !== today) {
      merged.demoDay = today;
      merged.demoPostponed = 0;
      merged.demoDone = 0;
    }
    return merged;
  }

  function persistLocal() {
    writeLocal(loadedKey, { ...L, version: serverVersion, timer: { ...L.timer, won: null } });
  }

  function say(text, undoFn = null, hold = false) {
    toastUndo = undoFn;
    const el = $o("toast");
    el.firstChild.textContent = text;
    el.lastChild.hidden = !undoFn;
    el.hidden = false;
    clearTimeout(toastTimer);
    if (!hold) toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }
  $o("toast").lastChild.onclick = () => {
    const fn = toastUndo;
    $o("toast").hidden = true;
    fn?.();
  };

  function buzz(pattern = 8) {
    try {
      navigator.vibrate?.(pattern);
    } catch {}
  }

  function readyAudio() {
    try {
      if (typeof AudioContext !== "undefined") {
        audioCtx = audioCtx || new AudioContext();
        audioCtx.resume?.();
      }
    } catch {}
  }

  function ringBell() {
    // Off screen, the phone rings for the timer.
    if (alarm.on && document.hidden) return;
    buzz([200, 120, 200]);
    try {
      if (!audioCtx) return;
      [659, 880].forEach((f, i) => {
        const o = audioCtx.createOscillator();
        const v = audioCtx.createGain();
        const t = audioCtx.currentTime + i * 0.28;
        o.frequency.value = f;
        v.gain.setValueAtTime(0.0001, t);
        v.gain.exponentialRampToValueAtTime(0.25, t + 0.03);
        v.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
        o.connect(v).connect(audioCtx.destination);
        o.start(t);
        o.stop(t + 0.75);
      });
    } catch {}
  }

  function getBank() {
    const today = todayKst(nowFn());
    if (!connected()) return Math.max(0, L.demoBank || 0);
    if (!serverAvailable) return 0;
    const { bankDelta } = pendingDelta(L.outbox, today);
    return Math.max(0, serverBank + bankDelta);
  }

  function getPostponedToday() {
    const today = todayKst(nowFn());
    if (!connected()) return Math.max(0, L.demoPostponed || 0);
    if (!serverAvailable) return POSTPONE_LIMIT;
    const { postponeDelta } = pendingDelta(L.outbox, today);
    return Math.max(0, serverPostponed + postponeDelta);
  }

  function getPostponeLeft() {
    if (connected() && !serverAvailable) return 0;
    return Math.max(0, POSTPONE_LIMIT - getPostponedToday());
  }

  function getDoneToday() {
    const today = todayKst(nowFn());
    if (!connected()) return Math.max(0, L.demoDone || 0);
    if (!serverAvailable) return 0;
    const { doneDelta } = pendingDelta(L.outbox, today);
    return Math.max(0, serverDoneToday + doneDelta);
  }

  function queueOutbox(entry) {
    L.outbox.push(entry);
    persistLocal();
  }

  // Cancels a recorded event: drop it if it never left, otherwise ask the server.
  function cancelEvent(id) {
    const entry = L.outbox.find((e) => e.type === "event" && e.id === id);
    if (entry) {
      entry.undone = true;
      persistLocal();
      return;
    }
    const sent = sentEvents.get(id);
    queueOutbox({ type: "undo", id: uuid(), eventId: id, day: sent?.day, payload: sent?.payload });
  }

  // Every screen reads the same day start, so redraw them together.
  function dayStartChanged() {
    setDayStart(L.dayStart);
    pass = [];
    tasks.replan.refresh();
    onDayStart(getDayStart());
  }

  function useDayStart(minutes) {
    if (minutes === L.dayStart) return;
    L.dayStart = minutes;
    dayStartChanged();
  }

  async function saveDayStart(minutes) {
    if (connected() && (!serverAvailable || !savesDayStart)) return "unavailable";
    useDayStart(minutes);
    if (!connected()) {
      persistLocal();
      render();
      return "saved";
    }
    queueStateChange(["day_start"]);
    await flushJob;
    await refreshFromServer();
    if (L.outbox.some((e) => e.type === "state" && "day_start" in e.changes)) return "waiting";
    return L.dayStart === minutes ? "saved" : "failed";
  }

  function applyServerState(st = {}) {
    savesDayStart = "day_start" in st;
    serverDayStart = Number(st.day_start) || 0;
    useDayStart(serverDayStart);
    if (st.plan) L.plan = st.plan;
    if (Array.isArray(st.firsts)) L.firsts = st.firsts;
    if (Array.isArray(st.wishes)) L.wishes = st.wishes;
    if (Array.isArray(st.wants)) L.wants = st.wants;
    if (st.rewards && typeof st.rewards === "object") L.rewards = st.rewards;
    if (st.timer && typeof st.timer === "object") {
      L.timer = { ...defaultLocal().timer, ...st.timer, won: L.timer.won };
    }
  }

  function queueStateChange(keys) {
    if (!connected()) return persistLocal();
    const liveIds = liveTasks(tasks.getState().items).map((x) => x.id);
    const pruned = pruneTimerMaps(L.timer.ms, L.timer.steps, liveIds, 20);
    L.timer.ms = pruned.ms;
    L.timer.steps = pruned.steps;
    const changes = {};
    for (const k of keys) {
      if (k === "plan") changes.plan = { w: L.plan.w, r: L.plan.r };
      if (k === "firsts") changes.firsts = L.firsts;
      if (k === "wishes") changes.wishes = cleanWishes(L.wishes);
      if (k === "wants") changes.wants = [...L.wants].slice(0, 4);
      if (k === "day_start") changes.day_start = L.dayStart;
      if (k === "rewards") changes.rewards = { ...L.rewards };
      if (k === "timer") {
        const serialized = JSON.stringify({ ...L.timer, won: null });
        if (serialized.length <= 4096) changes.timer = JSON.parse(serialized);
      }
    }
    if (!Object.keys(changes).length) return persistLocal();
    const entry = { type: "state", id: uuid(), seq: ++stateWriteSeq, changes };
    if (changes.firsts) entry.first = changes.firsts[0];
    if (changes.wishes) entry.wishBase = wishBase;
    L.outbox.push(entry);
    persistLocal();
    flushOutbox();
  }

  async function sendSingleEvent(entry) {
    const res = await api("/api/now/events", {
      method: "POST",
      timeoutMs: 15000,
      body: JSON.stringify(entry.payload),
    });
    if (res?.ok && res.data?.ok) {
      serverAvailable = true;
      if (typeof res.data.bank_minutes === "number") serverBank = res.data.bank_minutes;
      if (typeof res.data.postponed_today === "number") serverPostponed = res.data.postponed_today;
      return { status: "ok", data: res.data };
    }
    const httpStatus = res?.status || 0;
    if (httpStatus === 400 || httpStatus === 409) {
      return { status: "reject", code: res?.data?.code || "INVALID_NOW_EVENT" };
    }
    if (httpStatus === 404 || httpStatus === 503 || httpStatus === 502) {
      serverAvailable = false;
    }
    return { status: "retry" };
  }

  let flushJob = null;
  async function flushOutbox() {
    if (!connected() || flushing || !L.outbox.length) return;
    flushJob = sendOutbox();
    await flushJob;
  }

  async function sendOutbox() {
    flushing = true;
    clearTimeout(flushTimer);
    try {
      while (L.outbox.length) {
        const head = L.outbox[0];
        if (head.type === "event") {
          if (head.undone) {
            // A tried event may already be stored even if no answer came back.
            if (head.tried) L.outbox[0] = { type: "undo", id: uuid(), eventId: head.id };
            else L.outbox.shift();
            persistLocal();
            continue;
          }
          head.tried = true;
          persistLocal();
          const r = await sendSingleEvent(head);
          if (r.status === "ok") {
            sentEvents.set(head.id, { day: head.day, payload: head.payload });
            if (head.payload.kind === "done" && head.payload.counts_today && head.day === todayKst(nowFn())) {
              serverDoneToday += 1;
            }
            if (head.undone) {
              L.outbox[0] = { type: "undo", id: uuid(), eventId: head.id, day: head.day, payload: head.payload };
            } else {
              L.outbox.shift();
            }
            persistLocal();
          } else if (r.status === "reject") {
            L.outbox.shift();
            persistLocal();
            if (head.undone) continue;
            if (r.code === "POSTPONE_LIMIT") say("오늘은 3번 다 썼어요");
            else if (r.code === "BANK_NOT_ENOUGH") say("모은 시간이 모자라요");
            else say("기록을 저장하지 못했어요");
            render();
          } else {
            break;
          }
        } else if (head.type === "undo") {
          const res = await api(`/api/now/events/${encodeURIComponent(head.eventId)}/undo`, {
            method: "POST",
            timeoutMs: 15000,
          });
          if (res?.ok && res.data?.ok) {
            if (typeof res.data.bank_minutes === "number") serverBank = res.data.bank_minutes;
            if (typeof res.data.postponed_today === "number") serverPostponed = res.data.postponed_today;
            if (head.payload?.kind === "done" && head.payload.counts_today && head.day === todayKst(nowFn())) {
              serverDoneToday = Math.max(0, serverDoneToday - 1);
            }
            L.outbox.shift();
            persistLocal();
          } else if ([400, 404, 409].includes(res?.status)) {
            L.outbox.shift();
            persistLocal();
          } else {
            break;
          }
        } else if (head.type === "state") {
          const res = await api("/api/now/state", {
            method: "PATCH",
            timeoutMs: 15000,
            body: JSON.stringify(makeStatePatch(serverVersion, head.changes)),
          });
          if (res?.ok && res.data?.ok) {
            serverAvailable = true;
            serverVersion = Number(res.data.version) || serverVersion + 1;
            if ("day_start" in head.changes) serverDayStart = head.changes.day_start;
            L.outbox.shift();
            persistLocal();
          } else if (res?.status === 409 && res.data?.code === "VERSION_CONFLICT") {
            serverVersion = Number(res.data.version) || serverVersion;
            const st = res.data.state || {};
            // Our own earlier write whose answer was lost, not another device.
            if (Object.entries(head.changes).every(([k, v]) => JSON.stringify(v) === JSON.stringify(st[k]))) {
              L.outbox.shift();
              persistLocal();
              continue;
            }
            // Wishes are typed by hand, so carry them over instead of dropping them.
            const typed = L.outbox.filter((e) => e.type === "state" && e.changes.wishes).at(-1);
            // The day start was just picked on the settings screen, so it wins as well.
            const picked = L.outbox.filter((e) => e.type === "state" && "day_start" in e.changes).at(-1);
            const pending = L.outbox.filter((e) => e.type === "state" && e.first);
            applyServerState(st);
            L.outbox = L.outbox.filter((e) => e.type !== "state");
            if (picked) {
              useDayStart(picked.changes.day_start);
              L.outbox.push({ ...picked, changes: { day_start: L.dayStart } });
            }
            if (typed) {
              const mine = typed.changes.wishes;
              const known = new Set([...(typed.wishBase || []), ...mine.map((w) => w.t)]);
              const added = (Array.isArray(st.wishes) ? st.wishes : []).filter((w) => !known.has(w.t));
              L.wishes = cleanWishes([...mine, ...added]);
              L.outbox.push({ ...typed, changes: { wishes: L.wishes } });
            }
            // Rebuild snapshots in queue order, retaining each edit for a subsequent conflict.
            for (const entry of pending) {
              L.firsts = putFirst(L.firsts, entry.first.t, entry.first.a);
              L.outbox.push({ ...entry, changes: { firsts: L.firsts } });
            }
            if (picked || typed || pending.length) {
              persistLocal();
              render();
              continue;
            }
            persistLocal();
            say("다른 기기에서 바뀌어서 다시 불러왔어요");
            render();
            break;
          } else if (res?.status === 400) {
            L.outbox.shift();
            if ("day_start" in head.changes) useDayStart(serverDayStart);
            persistLocal();
            say("상태를 저장하지 못했어요");
          } else {
            if (res?.status === 404 || res?.status === 503) serverAvailable = false;
            break;
          }
        } else {
          L.outbox.shift();
          persistLocal();
        }
      }
    } finally {
      flushing = false;
      if (L.outbox.length && connected()) {
        flushTimer = setTimeout(async () => {
          await flushOutbox();
          render();
        }, serverAvailable ? 5000 : 60_000);
      }
    }
  }

  async function refreshFromServer() {
    syncStorageKey();
    if (!connected()) {
      serverAvailable = false;
      render();
      return;
    }
    await flushOutbox();
    if (L.outbox.length) {
      render();
      return;
    }
    const seq = ++readSeq;
    const writeSnap = stateWriteSeq;
    const today = todayKst(nowFn());
    let res;
    try {
      res = await api(`/api/now?from=${today}&to=${today}`, { timeoutMs: 15000 });
    } catch {}
    if (seq !== readSeq || writeSnap !== stateWriteSeq || L.outbox.length) return;
    if (!res?.ok || !res.data?.ok) {
      serverAvailable = false;
      render();
      return;
    }
    serverAvailable = true;
    serverVersion = Number(res.data.version) || 0;
    serverBank = Number(res.data.bank_minutes) || 0;
    serverPostponed = Number(res.data.postponed_today) || 0;
    const dayEntry = (res.data.days || []).find((d) => d.day === today);
    serverDoneToday = Number(dayEntry?.done) || 0;
    countedDay = today;
    applyServerState(res.data.state);
    persistLocal();
    // Another device moved the day start: these counts belong to a different day.
    if (today !== todayKst(nowFn())) return refreshFromServer();
    checkMissingRunningTask();
    render();
  }

  // Tells the server the app is in use. It answers with the previous time after two or
  // more days away, and keeps answering so until the owner presses restart.
  async function visit() {
    syncStorageKey();
    if (!connected()) return;
    const seq = ++visitSeq;
    const restart = Boolean(L.restart);
    const res = await api("/api/now/seen", {
      method: "POST",
      timeoutMs: 15000,
      body: JSON.stringify({ restart }),
    });
    if (seq !== visitSeq || !res?.ok || !res.data?.ok) return;
    if (restart) {
      L.restart = false;
      persistLocal();
    }
    visitDay = todayKst(nowFn());
    lastSeen = res.data.away ? res.data.seen : null;
    render();
  }

  function restart() {
    if (lastSeen === null) return;
    lastSeen = null;
    L.restart = true;
    persistLocal();
    visit();
  }

  function checkMissingRunningTask() {
    const tState = tasks.getState();
    if (!tState.initialLoaded || tState.blocked) return;
    const live = liveTasks(tState.items);
    if (L.timer.run && !live.some((x) => x.id === L.timer.run.id)) {
      L.timer.run = null;
      L.timer.peek = false;
      persistLocal();
      say("하던 일이 완료되거나 지워져서 타이머를 멈췄어요");
    }
    if (L.timer.aft && !live.some((x) => x.id === L.timer.aft.id)) {
      L.timer.aft = null;
      persistLocal();
    }
  }

  function finText(text, can = false) {
    $c("fit").textContent = text;
    $c("fic").hidden = !can;
  }

  function renderPlant(done, left, own = {}) {
    const info = { ...plantText(done, left) };
    if (own.title) info.title = own.title;
    if (own.text) info.subtitle = own.text;
    plantFile = `/assets/icons/plant-${plantImage(info.stage, info.full)}.svg`;
    for (const img of ovRoot.querySelectorAll("img[data-plant]"))
      if (!img.src.endsWith(plantFile)) img.src = plantFile;
    const src = `/assets/icons/plant-${own.stage === 0 ? 1 : plantImage(info.stage, info.full)}.svg`;
    if (!$c("pli").src.endsWith(src)) $c("pli").src = src;
    const key = `${done}/${info.total}`;
    if (plantKey !== key) {
      plantKey = key;
      const sprite = PX.sprite(info.stage, info.full, 1);
      plantCanvas.getContext("2d")?.clearRect(0, 0, 32, 42);
      paintCanvas(plantCanvas, sprite);
    }
    $c("plt").textContent = info.title;
    $c("pls").textContent = info.subtitle;
    $c("pl").setAttribute("aria-label", `${info.title}, ${info.subtitle}, 정원 보기`);
  }

  function holdRun() {
    const R = L.timer.run;
    if (!R) return;
    const now = nowFn();
    const left = R.five ? 0 : timerRemainingMs(R, now);
    L.timer.rem = left > 0 ? { id: R.id, ms: left, dur: R.dur, min: R.min } : null;
    L.timer.ms[R.id] = (L.timer.ms[R.id] || 0) + runElapsedMs(R, now);
    L.timer.last = R.id;
    L.timer.run = null;
  }

  function beginRun(id, min = 0) {
    const rem = L.timer.rem?.id === id ? L.timer.rem : null;
    const now = nowFn();
    const dur = (min || L.plan.w) * 60_000;
    L.timer.rem = null;
    L.timer.peek = false;
    L.timer.run = {
      id,
      at: now,
      ...(min || rem?.min ? { min: min || rem.min } : {}),
      ...(rem
        ? { end: now + rem.ms, dur: rem.dur }
        : dur
          ? { end: now + dur, dur }
          : {}),
    };
    $o("back").hidden = true;
    $o("js").textContent = "";
    queueStateChange(["timer"]);
    render();
    $o("foc").scrollTop = 0;
    $o("fb").focus({ preventScroll: true });
  }

  // Keeps the restart tab's five-minute history going, once per timer and only on the device that started it.
  function endFive(outcome, reason = null) {
    const title = L.fiveTitle;
    if (!title) return;
    L.fiveTitle = null;
    persistLocal();
    onFiveEnd({ title, outcome, reason });
  }

  // Hiding the overlay would leave the sound on, so the iframe itself must go.
  function stopCatVideo() {
    videoActive = false;
    clearInterval(videoListenTimer);
    videoIframe?.remove();
    videoIframe = null;
  }

  // YouTube answers only once its player is ready, so ask until it does.
  function listenToVideo(frame) {
    clearInterval(videoListenTimer);
    let tries = 0;
    const ask = () => {
      if (frame !== videoIframe || ++tries > 40) {
        clearInterval(videoListenTimer);
        return;
      }
      for (const msg of [
        { event: "listening", id: 1, channel: "widget" },
        { event: "command", func: "addEventListener", args: ["onStateChange"], id: 1, channel: "widget" },
        { event: "command", func: "addEventListener", args: ["onError"], id: 1, channel: "widget" },
      ]) {
        try {
          frame.contentWindow?.postMessage(JSON.stringify(msg), "https://www.youtube-nocookie.com");
        } catch {}
      }
    };
    videoListenTimer = setInterval(ask, 250);
    ask();
  }

  function renderCatBox(a) {
    const vd = $o("vd");
    if (!vd) return;
    const [vidId, vidTitle] = CAT_VIDEOS[a.vid ?? 0] || CAT_VIDEOS[0];
    if (videoActive && !videoFailed) {
      vd.classList.add("has-video");
      if (!videoIframe || !vd.contains(videoIframe)) {
        const frame = document.createElement("iframe");
        const origin = typeof location !== "undefined" ? location.origin : "";
        frame.src = youtubeEmbedUrl(vidId, origin);
        frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation");
        frame.setAttribute("allow", "autoplay; encrypted-media");
        frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
        frame.title = vidTitle;
        frame.onload = () => listenToVideo(frame);
        vd.replaceChildren(frame);
        videoIframe = frame;
      }
    } else {
      vd.classList.remove("has-video");
      videoIframe = null;
      vd.innerHTML = videoFailed
        ? `${CAT_SVG}<b>영상을 불러오지 못했어요</b>`
        : `${CAT_SVG}<b>${esc(vidTitle)}</b>`;
    }
    const vp = $o("vp");
    if (vp) vp.textContent = videoFailed ? "" : videoStatusText;
  }

  function onYoutubeMessage(e) {
    const a = L.timer.aft || lounge;
    if (!a || a.step !== "cat" || !videoIframe) return;
    if (e.origin === "https://www.youtube-nocookie.com" && e.source === videoIframe.contentWindow) {
      clearInterval(videoListenTimer);
    }
    const msg = parseYoutubeMessage(e.origin, e.source, videoIframe.contentWindow, e.data);
    if (!msg) return;
    if (msg.type === "ended") {
      stopCatVideo();
      videoStatusText = "영상이 끝나면 여기서 멈춰요.";
      renderCatBox(a);
      return;
    }
    if (msg.type === "error") {
      videoTried.add(a.vid);
      if (videoTried.size >= CAT_VIDEOS.length) {
        stopCatVideo();
        videoFailed = true;
        renderCatBox(a);
        return;
      }
      let next = nextVideoIndex(a.vid);
      while (videoTried.has(next)) next = nextVideoIndex(next);
      a.vid = next;
      videoIframe = null;
      videoFailed = false;
      if (a !== lounge) queueStateChange(["timer"]);
      renderCatBox(a);
    }
  }

  function startFiveMin(targetTaskId = null, onCancel = null, chosen = null) {
    onNavigateToday();
    const tState = tasks.getState();
    const view = pickCurrent({
      items: tState.items,
      chk: tState.chk,
      pass,
      last: L.timer.last,
      runId: targetTaskId || L.timer.run?.id || null,
      stepsMap: L.timer.steps,
      nowHHMM: nowKstHHMM(nowFn()),
      today: todayKst(nowFn()),
    });
    if (!view.task) {
      tasks.edit?.(null);
      return;
    }
    const title = view.step?.t ?? view.task.t;
    const action = chosen?.k === view.key ? chosen.t : firstStep(L.firsts, title, Boolean(view.step));
    countIn(action || title, () => {
      stopCatVideo();
      L.timer.aft = null;
      L.timer.rem = null;
      beginRun(view.task.id, 5);
      L.timer.run.five = true;
      // Doing the subtask itself needs no smaller action before it: 완료 checks it off.
      if (action && action !== title) L.timer.run.fa = { k: view.key, t: action };
      L.fiveTitle = view.task.t;
      L.timer.run.dur = 300_000;
      L.timer.run.end = L.timer.run.at + 300_000;
      queueStateChange(["timer"]);
      render();
    }, onCancel);
  }

  // Three seconds to breathe, or to change one's mind, before the timer starts.
  function countIn(text, start, onCancel = null) {
    countCancel = onCancel;
    readyAudio();
    $o("cw").textContent = text;
    $o("cnt").showModal();
    $o("cx").focus();
    let k = 3;
    const cn = $o("cn");
    const step = () => {
      if (!k) {
        countCancel = null;
        $o("cnt").close();
        return start();
      }
      cn.textContent = String(k);
      [...$o("cdr").children].forEach((d, i) => d.classList.toggle("off", i >= k));
      k--;
      cn.classList.remove("go");
      void cn.offsetWidth;
      cn.classList.add("go");
      buzz();
      countdownTimer = setTimeout(step, 1000);
    };
    clearTimeout(countdownTimer);
    step();
  }

  function openPlay(title, minutes) {
    const now = nowFn();
    const till = addMinutesHHMM(nowKstHHMM(now), minutes);
    L.timer.play = { t: title, dur: minutes * 60_000, end: now + minutes * 60_000, till };
    queueStateChange(["timer"]);
  }

  async function recordSpend(title, minutes) {
    if (!connected()) {
      L.demoBank = Math.max(0, (L.demoBank || 0) - minutes);
      persistLocal();
      return { ok: true };
    }
    const id = uuid();
    const payload = buildSpendEvent({ id, title, minutes });
    const entry = { type: "event", id, day: todayKst(nowFn()), payload };
    queueOutbox(entry);
    flushOutbox();
    return { ok: true, id };
  }

  async function postponeTask(task) {
    if (!task || postponing) return;
    if (connected() && !serverAvailable) {
      return say("지금은 미루기 횟수를 확인할 수 없어요");
    }
    const tState = tasks.getState();
    if (tState.blocked) {
      return say("할 일 연결을 점검해 주세요");
    }
    if (getPostponeLeft() <= 0) {
      return say("오늘은 3번 다 썼어요");
    }
    const today = todayKst(nowFn());
    const tomorrow = addDays(today, 1);
    const leftCount = Math.max(0, todayTopTasks(tState.items, today).filter((x) => x.id !== task.id).length);
    const evId = uuid();
    const payload = buildPostponeEvent({ id: evId, taskId: task.id, title: task.t, leftCount });
    const before = { aft: L.timer.aft, last: L.timer.last };
    const putBack = (text) => {
      pass = pass.filter((p) => p !== task.id);
      L.timer.aft = before.aft;
      L.timer.last = before.last;
      postponing = false;
      queueStateChange(["timer"]);
      say(text);
      render();
    };
    replan.invalidate([task.id]);
    postponing = true;
    pass.push(task.id);
    L.timer.last = null;
    L.timer.aft = null;
    render();

    if (connected()) {
      const r = await sendSingleEvent({ payload });
      if (r.status === "reject") {
        return putBack(r.code === "POSTPONE_LIMIT" ? "오늘은 3번 다 썼어요" : "미루기를 저장하지 못했어요");
      }
      if (r.status === "retry") {
        // The count may have been saved without an answer, so give it back.
        queueOutbox({ type: "undo", id: uuid(), eventId: evId });
        flushOutbox();
        return putBack("연결을 확인한 뒤 다시 미뤄 주세요");
      }
      sentEvents.set(evId, { day: today, payload });
    } else {
      L.demoPostponed = (L.demoPostponed || 0) + 1;
      persistLocal();
    }

    const moved = await tasks.setDueDate(task.id, realDate(tomorrow, task.time));
    if (!moved.ok) {
      if (connected()) {
        cancelEvent(evId);
        flushOutbox();
      } else {
        L.demoPostponed = Math.max(0, (L.demoPostponed || 0) - 1);
        persistLocal();
      }
      return putBack("날짜를 옮기지 못했어요");
    }

    postponing = false;
    queueStateChange(["timer"]);
    const msg =
      task.dl && off(task.dl, today) <= 0
        ? "내일로 옮김, 마감은 오늘"
        : `내일로 옮겼어요. 오늘 ${getPostponeLeft()}번 남음`;
    say(msg, async () => {
      const back = await tasks.setDueDate(task.id, moved.prevDate || "");
      if (!back.ok) return say("날짜를 되돌리지 못했어요");
      pass = pass.filter((p) => p !== task.id);
      if (connected()) {
        cancelEvent(evId);
        flushOutbox();
      } else {
        L.demoPostponed = Math.max(0, (L.demoPostponed || 0) - 1);
        persistLocal();
      }
      render();
    });
    render();
  }

  function addDays(ymd, days) {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  }

  async function finishCurrent(isStep, targetTask, targetStep) {
    if (!targetTask) return;
    buzz();
    $o("back").hidden = true;
    $o("js").textContent = "";
    const today = todayKst(nowFn());

    if (isStep && targetStep) {
      // Count first: the finished step leaves the list right away.
      L.timer.steps[targetTask.id] = (L.timer.steps[targetTask.id] || 0) + 1;
      const res = await tasks.completeWithResult([targetStep.id]);
      let stepDone = res.done.includes(targetStep.id);
      if (!stepDone && res.uncertain) {
        await tasks.load();
        const parent = liveTasks(tasks.getState().items).find((x) => x.id === targetTask.id);
        stepDone = Boolean(parent) && !parent.sub.some((x) => x.id === targetStep.id);
      }
      if (!stepDone) {
        L.timer.steps[targetTask.id] = Math.max(0, (L.timer.steps[targetTask.id] || 0) - 1);
        say("단계를 완료하지 못했어요");
      }
      queueStateChange(["timer"]);
      render();
      return;
    }

    const reward = L.rewards[targetTask.id] || DEFAULT_REWARD;
    const savedReward = L.rewards[targetTask.id] ? { ...L.rewards[targetTask.id] } : null;
    const countsToday = runsToday(targetTask, today);
    const leftCount = Math.max(
      0,
      todayTopTasks(tasks.getState().items, today).filter((x) => x.id !== targetTask.id).length,
    );

    holdRun();
    delete L.timer.ms[targetTask.id];
    delete L.timer.steps[targetTask.id];
    delete L.rewards[targetTask.id];
    L.timer.last = null;
    L.timer.rem = null;
    const evId = uuid();
    L.timer.won = {
      t: reward.t,
      m: reward.m,
      done: `${targetTask.t} 완료`,
      why: pickWish(L.wishes, targetTask.t),
      evId,
    };
    const job = { evId, taskId: targetTask.id, savedReward, countsToday, pending: true, undone: false, spend: null };
    wonJob = job;
    const work = tasks.completeWithResult([targetTask.id]);
    job.undo = work.undo;
    render();
    $o("won").scrollTop = 0;
    $o("wb").focus({ preventScroll: true });

    const res = await work;
    let confirmed = res.done.includes(targetTask.id);
    if (!confirmed && !job.undone && res.uncertain) {
      await tasks.load();
      confirmed = !liveTasks(tasks.getState().items).some((x) => x.id === targetTask.id);
    }
    job.pending = false;
    if (job.undone) return;

    if (!confirmed) {
      if (savedReward) L.rewards[targetTask.id] = savedReward;
      if (L.timer.won?.evId === evId) L.timer.won = null;
      if (job.spend) L.timer.play = null;
      queueStateChange(["rewards", "timer"]);
      say(job.spend ? "완료하지 못해서 노는 시간도 멈췄어요" : "완료하지 못해서 되돌렸어요");
      render();
      return;
    }

    if (!connected()) {
      L.demoBank = (L.demoBank || 0) + reward.m;
      if (countsToday) L.demoDone = (L.demoDone || 0) + 1;
      persistLocal();
    } else {
      const evPayload = buildDoneEvent({
        id: evId,
        taskId: targetTask.id,
        title: targetTask.t,
        minutes: reward.m,
        countsToday,
        leftCount,
      });
      queueOutbox({ type: "event", id: evId, day: today, payload: evPayload });
      queueStateChange(["rewards", "timer"]);
    }
    // '지금 쓰기' pressed while Google was still answering.
    if (job.spend) recordSpend(job.spend.t, job.spend.m);
    render();
  }

  function undoWon() {
    const w = L.timer.won;
    if (!w) return;
    const job = wonJob;
    if (!job || job.evId !== w.evId) return;
    if (job.undoList) return void job.undoList();
    job.undone = true;
    job.undo();
    if (job.savedReward) L.rewards[job.taskId] = job.savedReward;
    L.timer.won = null;
    if (!job.pending) {
      if (connected()) cancelEvent(job.evId);
      else {
        L.demoBank = Math.max(0, (L.demoBank || 0) - w.m);
        if (job.countsToday) L.demoDone = Math.max(0, (L.demoDone || 0) - 1);
      }
    }
    queueStateChange(["rewards", "timer"]);
    render();
    $c("fin").focus({ preventScroll: true });
  }

  // Subtasks finished from the list count like the ones finished on the card.
  function countSteps(parents, n) {
    for (const id of parents)
      L.timer.steps[id] = Math.max(0, (L.timer.steps[id] || 0) + n);
    queueStateChange(["timer"]);
    render();
  }

  function onTasksComplete({ done, removedTopLevel, stepParents = [], undo: undoTasks }) {
    const steps = stepParents.filter((id) => !done.includes(id));
    if (steps.length) countSteps(steps, 1);
    const unstep = () => steps.length && countSteps(steps, -1);
    const today = todayKst(nowFn());
    const { totalMinutes, todayDoneDelta, entries } = computeRewardsForCompletion(
      removedTopLevel,
      L.rewards,
      today,
    );
    if (!entries.length) return { undo: unstep };

    const eventIds = [];
    const savedRewards = [];
    const leftCount = todayTopTasks(tasks.getState().items, today).length;
    for (const entry of entries) {
      const tid = entry.task.id;
      if (L.rewards[tid]) {
        savedRewards.push([tid, { ...L.rewards[tid] }]);
        delete L.rewards[tid];
      }
      const evId = uuid();
      eventIds.push({ evId, minutes: entry.reward.m, countsToday: entry.countsToday });
      if (connected()) {
        queueOutbox({
          type: "event",
          id: evId,
          day: today,
          payload: buildDoneEvent({
            id: evId,
            taskId: tid,
            title: entry.task.t,
            minutes: entry.reward.m,
            countsToday: entry.countsToday,
            leftCount,
          }),
        });
      } else {
        L.demoBank = (L.demoBank || 0) + entry.reward.m;
        if (entry.countsToday) L.demoDone = (L.demoDone || 0) + 1;
      }
    }
    // The same screen as after finishing from the now card, unless something is going on.
    const T = L.timer;
    const shown = Boolean(undoTasks) && !T.run && !T.won && !T.aft && !T.play && !$o("cnt").open;
    const wonId = eventIds[0].evId;
    if (shown) {
      const [{ task, reward }] = entries;
      const same = entries.every((e) => e.reward.t === reward.t);
      T.won = {
        t: same ? reward.t : DEFAULT_REWARD.t,
        m: totalMinutes,
        done: entries.length > 1 ? `할 일 ${entries.length}개 완료` : `${task.t} 완료`,
        why: pickWish(L.wishes, task.t),
        evId: wonId,
      };
      wonJob = { evId: wonId, undoList: undoTasks };
    }
    if (connected()) {
      queueStateChange(["rewards"]);
      flushOutbox();
    } else {
      persistLocal();
    }
    render();
    if (shown) {
      $o("won").scrollTop = 0;
      $o("wb").focus({ preventScroll: true });
    }

    return {
      shown,
      text: `${hm(totalMinutes)}을 얻었어요`,
      undo() {
        unstep();
        if (L.timer.won?.evId === wonId) L.timer.won = null;
        for (const [tid, rw] of savedRewards) L.rewards[tid] = rw;
        if (connected()) {
          for (const ev of eventIds) {
            cancelEvent(ev.evId);
          }
          queueStateChange(["rewards"]);
          flushOutbox();
        } else {
          L.demoBank = Math.max(0, (L.demoBank || 0) - totalMinutes);
          L.demoDone = Math.max(0, (L.demoDone || 0) - todayDoneDelta);
          persistLocal();
        }
        render();
      },
    };
  }

  const reasonText = (a) => [WHY[a.why], a.txt?.trim()].filter(Boolean).join(", ");

  function noteReason(a) {
    const tState = tasks.getState();
    const x = liveTasks(tState.items).find((item) => item.id === a.id);
    if (!x) return;
    const text = reasonText(a);
    if (!text || a.noted) return;
    a.noted = true;
    if (connected()) {
      const evId = uuid();
      queueOutbox({
        type: "event",
        id: evId,
        day: todayKst(nowFn()),
        payload: buildReasonEvent({ id: evId, taskId: x.id, title: x.t, reason: text }),
      });
      flushOutbox();
    }
  }

  function openLounge() {
    readyAudio();
    lounge = { step: "cat", vid: nextVideoIndex(lounge?.vid) };
    videoTried = new Set([lounge.vid]);
    videoFailed = false;
    videoActive = true;
    videoStatusText = "영상이 끝나면 여기서 멈춰요.";
    videoIframe = null;
    $o("aft").dataset.s = "cat";
    $o("ab").innerHTML =
      `<div class="nt"><button class="home" data-af="shut" type="button">처음으로</button><span></span></div>` +
      `<div id="vd"></div><p class="vp" id="vp"></p>` +
      `<div class="en"><button class="ab sb" type="button" data-af="next">다른 영상 보기</button></div>`;
    renderCatBox(lounge);
    render();
    $o("ab").querySelector(".home").focus({ preventScroll: true });
  }
  function closeLounge() {
    lounge = null;
    stopCatVideo();
    render();
  }

  function renderAfter() {
    const a = L.timer.aft;
    if (!a && lounge) {
      $o("aft").hidden = false;
      return;
    }
    $o("aft").hidden = !a || Boolean(a.peek);
    if (!a || a.peek) {
      if (!a) stopCatVideo();
      afterKey = "";
      return;
    }
    if (a.step !== "cat") stopCatVideo();
    const tState = tasks.getState();
    const x = liveTasks(tState.items).find((item) => item.id === a.id);
    if (!x) {
      stopCatVideo();
      L.timer.aft = null;
      return;
    }
    const view = pickCurrent({
      items: tState.items,
      chk: tState.chk,
      runId: x.id,
      stepsMap: L.timer.steps,
      nowHHMM: nowKstHHMM(nowFn()),
      today: todayKst(nowFn()),
    });
    const nm = esc(view.step ? view.step.t : x.t);
    const hd = (t, b = "처음으로", i = "ah") =>
      `<div class="nt"><button class="home" data-af="${i}" type="button">${b}</button><span id="at">${t}</span></div>`;
    const rg = (cls = "") =>
      `<div class="rg ${cls}" role="timer"><div id="aarc">${ringSvg(cls ? SMALL_RING : { dots: 44, dot: 12 })}</div><b id="al">0:00</b></div>`;
    const goButtons = `<div class="en"><button class="ab wn" type="button" data-af="go">레츠고! ${a.min}분 시작</button><button class="ab wh" type="button" data-af="kit">5분 응급키트</button></div>`;
    const left = getPostponeLeft();

    // Never recreate the cat iframe on unrelated re-renders.
    if (a.step === "cat" && afterKey === `${a.id}:cat` && $o("vd")) {
      $o("aft").dataset.s = "cat";
      return;
    }

    // Rebuilding would drop the keyboard focus, so only do it when something changed.
    const typing = ovRoot.activeElement?.matches?.("#ay, #am");
    const sig = JSON.stringify([a.id, a.step, a.why, a.min, a.stop, a.early, a.did, a.doing, a.vid, L.plan.r, nm, left, serverAvailable]);
    if (afterKey === `${a.id}:${a.step}` && (typing || afterSig === sig)) return;
    afterSig = sig;
    $o("aft").dataset.s = a.step;
    if (a.step === "ask") {
      $o("ab").innerHTML =
        hd(a.early ? "잠깐 멈춤" : `${a.did}분 끝`, a.early ? "하던 일로" : "처음으로", a.early ? "back" : "ah") +
        (a.early && !a.run?.dur ? "" : `<div class="clk">${rg("")}</div>`) +
        `<div class="aq"><p>${a.early ? "끝내기 전에 확인해요" : `${a.did}분 지났어요`}</p><h3 tabindex="-1">${nm}<br>다 했어요?</h3></div>` +
        `<div class="ad"><p>시간이 더 필요하면</p><div>${[10, 20, 30].map((m) => `<button type="button" data-ad="${m}">+${m}분</button>`).join("")}</div></div>` +
        `<button class="ab big" style="margin-top:20px" type="button" data-af="yes">${icon("trophy", 40, 36)}내가 해냄</button>` +
        `<button class="ab gh" type="button" data-af="${a.early ? "back" : "why"}">${a.early ? "아직이에요, 이어서 하기" : "못했음"}</button>`;
    } else if (a.step === "why") {
      $o("ab").innerHTML =
        (a.stop ? hd("잠깐 멈춤", "하던 일로", "back") : hd("못했음")) +
        `<div class="hq"><h3 tabindex="-1">${a.stop ? "그만두기 전에,<br>뭐 때문이에요?" : "괜찮아요,<br>뭐 때문이었어요?"}</h3><img src="${plantFile}" width="60" height="75" alt="" /></div>` +
        `<div role="radiogroup" aria-label="못한 이유">${WHY.map((w, i) => `<button type="button" class="pk" role="radio" data-why="${i}" aria-checked="${a.why === i}"><i></i><span><b>${w}</b></span></button>`).join("")}</div>` +
        `<input class="wi" id="ay" maxlength="80" autocomplete="off" placeholder="직접 적기" aria-label="이유 직접 적기" value="${esc(a.txt || "")}">` +
        `<h4>이제 어떻게 할까요?</h4>` +
        `<button class="ab pr" type="button" data-af="how">계속하기</button>` +
        `<button class="ab sb" type="button" data-af="late" ${left ? "" : "disabled"}>미루기<span>${left ? `내일로 옮겨요. 오늘 ${left}번 남음` : connected() && !serverAvailable ? "횟수를 확인할 수 없어요" : "오늘은 3번 다 썼어요"}</span></button>` +
        (a.stop ? `<button class="ab qt" type="button" data-af="quit">그만하기</button>` : "");
    } else if (a.step === "how") {
      $o("ab").innerHTML =
        hd("계속하기", "이전으로", "why") +
        `<h3 tabindex="-1" style="margin-top:24px">어떻게 이어서 할까요?</h3>` +
        `<button class="rf" type="button" data-af="rest"><span><b>리프레시가 필요해</b>${L.plan.r || 10}분 동안 기분 바꾸고 와요</span></button>` +
        `<h4 style="margin-bottom:0">바로 이어서 하기</h4><p style="margin:2px 0 0;color:var(--mute)">몇 분 더 할까요?</p>` +
        `<div class="mn">${[10, 20, 30, 50].map((m) => `<button type="button" data-mn="${m}" aria-pressed="${a.min === m}">${m}분</button>`).join("")}</div>` +
        `<input class="wi" id="am" type="number" inputmode="numeric" min="1" max="180" placeholder="직접 정하기" aria-label="몇 분 할지 직접 정하기" value="${[10, 20, 30, 50].includes(a.min) ? "" : a.min}">` +
        `<button class="ab pr" style="margin-top:20px" type="button" data-af="go" id="ag">${a.min}분 시작</button>`;
    } else if (a.step === "rest") {
      $o("ab").innerHTML =
        hd("쉬는 중") +
        `<div class="rh2"><h3 tabindex="-1" id="arh">뭐 하고<br>올까요?</h3>${rg("s")}</div>` +
        REFRESH_ITEMS.map(
          ([label, pic], i) =>
            `<button class="it" type="button" data-do="${i}" aria-pressed="${a.doing === i}">${icon(pic, 40)}<span>${label}</span></button>`,
        ).join("") +
        `<button class="it" type="button" data-af="cat">${icon("cat", 40)}<span>고양이 영상 보기<small>누를 때마다 다른 영상 하나</small></span></button>` +
        goButtons;
    } else if (a.step === "cat") {
      $o("ab").innerHTML =
        hd("", "리프레시로", "rest") +
        `<div id="vd"></div><p class="vp" id="vp"></p>` +
        goButtons;
      renderCatBox(a);
    }
    const k = `${a.id}:${a.step}`;
    if (k !== afterKey) {
      afterKey = k;
      $o("aft").scrollTop = 0;
      $o("ab").querySelector("h3,.home")?.focus({ preventScroll: true });
    }
  }

  // A flower for every ten minutes, or a heart for each of the five.
  function drawRunRing(R, left) {
    const each = R.five ? 60_000 : 600_000;
    const all = Math.floor(R.dur / each);
    const key = `${R.five ? "five" : "run"}:${R.dur}`;
    const host = $o("arc");
    if (host.dataset.key !== key) {
      host.dataset.key = key;
      host.innerHTML = ringSvg({
        dots: R.five ? 25 : 50,
        dot: R.five ? 8 : 6,
        mark: R.five ? "heart" : "flower",
        marks: Array.from({ length: all }, (_, i) => ((i + 1) * each) / R.dur),
      });
    }
    const past = Math.max(0, R.dur - left);
    lightRing(host.firstChild, past / R.dur);
    const n = Math.floor(past / each);
    const text = R.five
      ? n ? `${n}분 회복했어` : "1분마다 하트가 켜져"
      : n ? `꽃 ${n}송이 피었어` : all ? "10분마다 꽃이 피어" : "";
    if ($o("cap").textContent !== text) $o("cap").textContent = text;
  }

  function pauseButton(button, shown, paused) {
    const label = paused ? "이어서 하기" : "일시정지";
    button.hidden = !shown;
    if (button.textContent === label) return;
    const path = paused
      ? "M1 0h2v8h-2zM3 1h1v6h-1zM4 2h1v4h-1zM5 3h2v2h-2z"
      : "M1 0h2v8h-2zM5 0h2v8h-2z";
    button.innerHTML = `<svg viewBox="0 0 8 8" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path d="${path}"/></svg>${label}`;
  }

  function togglePause() {
    const R = L.timer.run;
    if (!R) return;
    buzz();
    readyAudio();
    $o("back").hidden = true;
    L.timer.run = (R.hz ? resumeRun : pauseRun)(R, nowFn());
    queueStateChange(["timer"]);
    tick();
  }

  function showingFirst(run, now) {
    return Boolean(run?.five && run.fa && run.fa.k === currentView?.key &&
      timerRemainingMs(run, now) > 0);
  }

  function focusText(run, now) {
    const view = currentView;
    if (!view?.task || view.task.id !== run.id) return;
    const title = view.step?.t ?? view.task.t;
    const first = showingFirst(run, now);
    const big = first ? run.fa.t : title;
    const over = run.five && timerFinished(run, now);
    const pic = `/assets/icons/${run.five ? "heart" : "flower"}.svg`;
    if (!$o("fdi").src.endsWith(pic)) $o("fdi").src = pic;
    const put = (id, text) => {
      const node = $o(id);
      if (node.textContent !== text) node.textContent = text;
    };
    put("fw", first ? title : view.step
      ? `${view.task.t}, ${view.totalSteps}단계 중 ${view.doneSteps + 1}단계`
      : view.totalSteps ? "단계를 모두 끝냈어요" : "");
    put("fb", big);
    $o("fb").classList.toggle("long", big.length > 18);
    if ($o("g2").hidden !== first) $o("g2").hidden = first;
    if ($o("five").hidden !== !run.five) $o("five").hidden = !run.five;
    put("fdt", first ? "했어요" : view.step && view.remainingSteps > 1 ? "완료하고 다음 단계" : "완료");
    put("fvt", over ? "5분 해냈어요. 여기서 그만해도 돼요."
      : run.hz ? "멈춰 있어요. 돌아오면 이어서 해요."
      : first ? "이것만 하면 시작한 거예요."
      : run.st ? "시작했어요! 이대로 조금만 더 해요." : "이 5분만 하면 돼요.");
  }

  function tick() {
    const now = nowFn();
    const clock = $c("clock");
    if (clock) {
      const { date, time } = moment(now);
      if (clock.textContent !== `${date} ${time}`) clock.textContent = `${date} ${time}`;
    }
    const R = L.timer.run;
    if (R) {
      const ms = timerRemainingMs(R, now);
      if (R.end && !R.five && timerFinished(R, now)) {
        const id = R.id;
        const peek = L.timer.peek;
        holdRun();
        L.timer.peek = false;
        L.timer.rem = null;
        L.timer.aft = { id, peek, step: "ask", min: 30, did: Math.round((R.dur || 0) / 60_000) };
        ringBell();
        if ($o("tim").open) $o("tim").close();
        queueStateChange(["timer"]);
        render();
        return;
      }
      const m = Math.floor(((L.timer.ms[R.id] || 0) + runElapsedMs(R, now)) / 60_000);
      const tLabel = m ? `${m}분째` : "방금 시작";
      const over = Boolean(R.five && R.end && ms === 0);
      const clocked = timed(R);
      if (over && !R.rung) {
        R.rung = true;
        ringBell();
        endFive("completed");
      }
      $o("tmr").hidden = !clocked;
      $o("foc").classList.toggle("hz", Boolean(R.hz));
      pauseButton($o("ps1"), clocked && !over, R.hz);
      pauseButton($o("ps2"), !clocked, R.hz);
      if (clocked) {
        $o("left").textContent = mmss(ms);
        drawRunRing(R, ms);
      }
      $o("pln").hidden = Boolean(R.five);
      $o("kit").hidden = !R.five || over;
      $o("foc").classList.toggle("five", Boolean(R.five));
      $o("plw").textContent = R.min ? `${R.min}분 하는 중` : L.plan.w ? planLabel(L.plan) : "시간 없이 하는 중";
      $o("more").hidden = !over;
      $o("fin2").hidden = !over;
      $o("fd").hidden = over;
      $o("jot").hidden = over && !$o("ji").value && ovRoot.activeElement !== $o("ji");
      $o("f2t").textContent = currentView?.step ? "이 단계 해냄" : "내가 해냄";
      const paused = R.hz ? Math.floor((now - R.hz) / 60_000) : 0;
      $o("ft").textContent = !R.hz ? `하는 중, ${tLabel}` : paused > 0 ? `멈춘 지 ${hm(paused)}` : "잠깐 멈췄어요";
      focusText(R, now);
      if (L.timer.peek && !L.timer.won) {
        $c("nh").textContent = R.hz ? "멈춤" : "하는 중";
        $c("why").textContent = !clocked ? tLabel : over ? "5분 해냈어요" : `${mmss(ms)} 남음`;
        finText(R.hz ? "이어서 하기" : "하던 일로 돌아가기");
        $c("other").hidden = true;
        $c("hate").hidden = true;
      }
    }

    const a = L.timer.aft;
    if (a) {
      const ms = a.end ? Math.max(0, a.end - now) : 0;
      if (a.end && !ms && !a.rung) {
        a.rung = true;
        ringBell();
        queueStateChange(["timer"]);
      }
      if (!a.peek) {
        const ring = $o("aarc")?.firstChild;
        if (ring && a.step === "ask") {
          const early = a.early && a.run?.dur;
          lightRing(ring, early ? a.run.left / a.run.dur : 1);
          $o("al").textContent = mmss(early ? a.run.left : 0);
        } else if (ring) {
          lightRing(ring, a.end ? ms / (a.dur || 1) : 0);
          $o("al").textContent = mmss(ms);
        }
        const at = $o("at");
        if (a.step === "rest") {
          if (at) at.textContent = ms ? "쉬는 중" : "쉬는 시간 끝";
          const arh = $o("arh");
          if (!ms && arh) arh.textContent = "다 쉬었어요";
        }
        if (a.step === "cat" && at) {
          at.textContent = ms ? `${mmss(ms)} 남음` : "쉬는 시간 끝";
        }
      } else if (!L.timer.won) {
        $c("nh").textContent = a.end ? "쉬는 중" : a.early ? "멈춤" : "시간 끝";
        $c("why").textContent = !a.end
          ? "다 했는지 알려 주세요"
          : ms
            ? `${mmss(ms)} 남음`
            : "다 쉬었어요";
        finText("보던 화면으로 돌아가기");
        $c("other").hidden = true;
        $c("hate").hidden = true;
      }
    }

    const p = L.timer.play;
    if (p?.end) {
      const ms = Math.max(0, p.end - now);
      $c("pt").textContent = mmss(ms);
      lightRing($c("parc").firstChild, ms / (p.dur || 1));
      if (!ms) {
        $c("sub").textContent = "노는 시간이 끝났어요.";
        if (!p.rung) {
          p.rung = true;
          ringBell();
        }
      }
    }
  }

  const replan = mountReplan({
    tasks, api, storage, now: nowFn, say, render, startFiveMin, card: $c, overlay: $o,
    reset() { pass = []; L.timer.last = null; persistLocal(); overdue.picks.clear(); },
    picks: () => overdue.picks,
  });
  const overdue = mountOverdue({
    tasks, now: nowFn, say, buzz, render, overlay: $o, openReplan: () => replan.open(),
    goHome() {
      onNavigateToday();
      render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
    },
    goList() {
      showTasks(3);
      render();
    },
  });
  let front = null;
  const daily = mountToday({
    card: $c, overlay: $o, tasks, api, connected, nowFn, storage, say, buzz, render, overdue,
    onEnergy, onNavigateCalendar, onNavigateMemo, onOpenEvent, eventNote, demoEvents,
    view: () => currentView,
    start(id) {
      pass = pass.filter((p) => p !== id);
      front = null;
      beginRun(id);
    },
    async bringForward(id, today) {
      const task = tasks.replan.find(id);
      if (!task) return;
      if (!task.d || !runsToday(task, today)) {
        const r = await tasks.setDueDate(id, today);
        if (!r.ok) return say("오늘로 옮기지 못했어요");
      }
      pass = pass.filter((p) => p !== id);
      front = id;
      render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
    },
  });
  const suggest = mountSuggest({
    card: $c, overlay: $o, tasks, api, connected, nowFn, storage, say, render,
    mode: () => daily.mode(),
    aiReady: () => connected() && suggestAi(),
    bringForward(id) {
      pass = pass.filter((p) => p !== id);
      front = id;
      scrollTo(0, 0);
    },
    letGo(id) {
      if (front === id) front = null;
    },
  });
  const sky = mountSky({ canvas: $c("sky"), frame: $c("frm"), shade: $c("shd"), nowFn });
  $c("wth").onclick = () => onOpenWeather();
  // A tapped notice brings its task to the front; "go" starts it as well.
  // The widget on the home screen opens the today tab, then what its button promised.
  let called = null;
  async function answer(action) {
    called = action;
    const { act, widget } = action;
    if (widget) {
      onNavigateToday();
      alarm.close();
      scrollTo(0, 0);
      if (act === "today") return;
    }
    const loaded = () => {
      const { liveMode, initialLoaded, blocked } = tasks.getState();
      return connected() && liveMode && initialLoaded && !blocked;
    };
    const find = () => liveTasks(tasks.getState().items).find((x) => x.id === action.id);
    // A closed app has just started and may still be connecting.
    for (let i = 0; i < 60 && !loaded(); i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (called !== action) return;
    }
    // Wait for the newest timer: starting on an old one would be undone as a conflict.
    for (let i = 0, seq; i < 3 && readSeq !== seq; i++) {
      seq = readSeq + 1;
      await refreshFromServer();
    }
    if (action.id && !find()) await tasks.load();
    if (called !== action) return;
    called = null;
    if (!loaded()) return say("할 일을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요");
    // A timer that is already on comes before any other button of the widget.
    const running = widget && act !== "rest" && L.timer.run;
    if (act === "run" && !running) return;
    if (widget && action.id && !running) {
      const { items, chk } = tasks.getState();
      const now = nowFn();
      if (!pickQueue(items, chk, nowKstHHMM(now), todayKst(now)).some((x) => x.id === action.id))
        return say("이미 끝냈거나 옮긴 일이에요");
    }
    if (action.id && !running && !find()) return say("이미 끝냈거나 옮긴 일이에요");
    onNavigateToday();
    alarm.close();
    replan.close();
    overdue.close();
    clearTimeout(countdownTimer);
    countCancel = null;
    for (const d of ovRoot.querySelectorAll("dialog[open]")) d.close();
    stopCatVideo();
    if (act === "rest") return daily.ask("rest");
    if (running) {
      if (L.timer.peek) {
        L.timer.peek = false;
        queueStateChange(["timer"]);
      }
      return render();
    }
    pass = pass.filter((id) => id !== action.id);
    const same = L.timer.run?.id === action.id;
    L.timer.aft = L.timer.play = L.timer.won = null;
    L.timer.peek = false;
    if (same) {
      L.timer.run = resumeRun(L.timer.run, nowFn());
    } else {
      endFive("incomplete");
      holdRun();
      if (act === "go" && !widget) return beginRun(action.id);
      front = action.id;
    }
    queueStateChange(["timer"]);
    render();
    scrollTo(0, 0);
    lounge = null;
    if (!same) $c("big").focus({ preventScroll: true });
    if (!widget) return;
    if (act === "five") return startFiveMin(action.id);
    if (act === "hate") return $c("hate").onclick();
    countIn(currentView.step?.t ?? currentView.task.t, () => {
      front = null;
      beginRun(action.id);
    });
  }
  const alarm = mountPhoneAlarm({ overlay: $o, line: $c("alr"), say, buzz, render, act: answer });
  mountPhoneUpdate({ line: $c("upl"), buzz });
  function showTasks(tab) {
    tasks.showList(tab);
    onNavigateTasks();
    scrollTo(0, 0);
  }
  tasks.onReview(() => {
    restart();
    overdue.open("list");
  });

  function render() {
    // The day start is stored per account, so read it before anything asks for today.
    syncStorageKey();
    const now = nowFn();
    const today = todayKst(now);
    const nowHHMM = nowKstHHMM(now);
    const tState = tasks.getState();

    const unavailableTasks = tState.liveMode && (!tState.initialLoaded || tState.blocked);
    const inUse = !!(L.timer.run || L.timer.won || L.timer.aft || L.timer.play || $o("cnt").open);
    setFinishedSteps(L.timer.steps);
    const back = lastSeen !== null && !unavailableTasks && !inUse;
    const rp = replan.sync(tState, today, inUse || back);
    // Days away come first, then today's tasks whose time has passed.
    // A task called up by its notice stays in front until the app is left.
    // Low energy and rest days ask for nothing that was missed.
    const mode = daily.mode();
    const greet = !front && mode === "normal" && (back || rp.greet);
    if (mode !== "normal") $c("rps").hidden = true;
    $c("now").classList.toggle("bk", greet);
    $c("now").classList.toggle("pl", Boolean(L.timer.play));
    $c("nd").textContent = greet ? "" : formatHeaderDate(today);
    $c("wti").src = `/assets/icons/${/^(cloud|rain|snow)$/.test(weather) ? `weather-${weather}` : isNight(now) ? "moon" : "sun"}.svg`;
    const view = pickCurrent({
      items: tState.items,
      chk: tState.chk,
      pass,
      last: L.timer.last,
      runId: L.timer.run?.id || front,
      stepsMap: L.timer.steps,
      nowHHMM,
      today,
    });
    pass = view.pass;
    currentView = view;
    if (!view.task) front = null;

    const todayLeft = todayTopTasks(tState.items, today).length;
    const todayDone = getDoneToday();
    const reviewing = overdue.sync(inUse || rp.open);
    ovRoot.host.toggleAttribute("data-overdue", reviewing);
    const x = view.task;
    const step = view.step;
    const later = view.later;
    daily.update({
      greet,
      busy: inUse,
      done: todayDone,
      chosen: Boolean(front),
      ready: !unavailableTasks && (!connected() || tState.liveMode),
    });
    instead =
      unavailableTasks || greet || inUse || front
        ? null
        : daily.card({ task: x, title: step?.t ?? x?.t, left: todayLeft, done: todayDone });
    // Nothing left today: say whether something was done, and offer what is written down.
    const idle =
      !unavailableTasks && !greet && !inUse && !front && !x && !todayLeft && mode !== "rest" && !instead?.big && !rp.finished && !rp.open;
    const counted = !connected() || (serverAvailable && countedDay === today);
    if (idle && counted) {
      const text = mode === "low" ? todayDone && "이만하면 충분해요" : todayDone ? "이제 마음 편히 쉬어도 돼요" : "화분은 그대로 있어요";
      if (text) instead = { ...instead, plant: { ...instead?.plant, text } };
    }
    suggest.sync(idle && !reviewing);
    renderPlant(todayDone, todayLeft, instead?.plant);
    $c("other").textContent = "다른 일";
    $c("hate").textContent = "하기 싫어";
    const didMin = x && L.timer.ms[x.id] ? Math.floor(L.timer.ms[x.id] / 60_000) : -1;

    if (unavailableTasks) {
      $c("nh").textContent = "오늘";
      $c("why").textContent = "";
      $c("big").textContent = !tState.initialLoaded
        ? "할 일을 불러오고 있어요"
        : "할 일 연결을 점검해 주세요";
      $c("big").className = "long";
      $c("big").disabled = true;
      $c("sub").textContent = tState.initialLoaded
        ? "마지막 목록으로 대기 중이에요. 연결이 돌아오면 다시 불러올게요."
        : "잠시만 기다려 주세요.";
      $c("g1").innerHTML = "";
      finText("다시 불러오기");
      $c("other").hidden = true;
      $c("hate").hidden = true;
    } else {
      $c("nh").textContent = !x ? "오늘" : later ? "다음" : "지금";
      const big = !x ? (rp.finished ? "오늘은 여기까지예요" : !idle || (counted && todayDone) ? "할 일을 다 했어요" : "오늘 할 일이 없어요") : step ? step.t : x.t;
      const whyParts = !x
        ? idle && counted ? [todayDone ? `오늘 ${todayDone}개 해냈어요` : "비어 있는 날이에요"] : []
        : step
          ? [
              later ? `${x.time}부터` : "",
              x.t,
              `${view.totalSteps}단계 중 ${view.doneSteps + 1}단계`,
            ].filter(Boolean)
          : [
              x.time ? (later ? `${x.time}부터` : x.time) : "",
              x.rank ? `${x.rank}순위` : "",
              dueText(x, today),
            ].filter(Boolean);
      if (didMin > 0) whyParts.push(`${didMin}분 했어요`);
      $c("why").textContent = whyParts.join(", ");
      $c("big").textContent = big;
      $c("big").className = big.length > 18 ? "long" : "";
      $c("big").disabled = !x;
      $c("big").setAttribute("aria-label", x ? `${big}, 열어서 수정` : big);
      $c("sub").textContent = !x
        ? todayLeft
          ? "체크한 할 일은 PUSH를 눌러야 완료돼요."
          : "쉬어도 되고, 더 해도 돼요."
        : step
          ? ""
          : view.totalSteps && !view.remainingSteps
            ? "단계를 모두 끝냈어요. 완료를 누르면 마무리돼요."
            : stripHttpUrls(x.m || "");
      const wishText = x ? pickWish(L.wishes, x.t) : "";
      $c("g1").innerHTML = x
        ? `<button type="button" id="wg"${wishText ? "" : ' class="lk"'}>${esc(wishText) || "잊지 말아야 할 본질 적기"}</button>`
        : "";
      if (x && $c("g1").innerHTML) $c("sub").textContent = "";
      finText(!x ? "할 일 추가" : didMin >= 0 ? "이어서 하기" : "실행하기", Boolean(x));
      $c("other").hidden = view.queue.length < 2;
      $c("hate").hidden = !x || Boolean(L.timer.run);
    }

    if (instead) {
      if (instead.head) $c("nh").textContent = instead.head;
      if (instead.big) {
        $c("why").textContent = instead.why;
        $c("big").textContent = instead.big;
        $c("big").className = instead.big.length > 18 ? "long" : "";
        $c("big").disabled = instead.fin[1] !== "five";
        $c("big").setAttribute("aria-label", instead.big);
        $c("sub").textContent = instead.line;
        $c("g1").innerHTML = "";
        finText(instead.fin[0], Boolean(instead.water));
      }
      for (const id of ["other", "hate"]) {
        const own = instead[id];
        if (own) $c(id).textContent = own[0];
        if (own || own === null) $c(id).hidden = !own;
      }
      if (mode === "rest") $c("hate").hidden = true;
    }

    const bank = getBank();
    const showBank = bank > 0 && (!connected() || serverAvailable);
    $c("bank").hidden = !showBank;
    $c("bank").textContent = `모은 시간 ${hm(bank)}`;

    $c("til").hidden = !greet;
    if (greet) {
      const count = (g) => tState.items.filter((i) => !i.arc && group(i, today) === g).length;
      const hello = back ? "오랜만이에요!" : "아직 오늘이에요!";
      const last = back ? moment(lastSeen) : null;
      if (!todayDone && todayLeft) $c("pls").textContent = "하나 해내면 자라기 시작해요";
      else if (!back) $c("pls").textContent = `오늘 ${todayDone}개 해냈어요`;
      $c("nh").textContent = "지금";
      $c("why").textContent = "";
      $c("big").textContent = hello;
      $c("big").className = "";
      $c("big").disabled = true;
      $c("big").setAttribute("aria-label", hello);
      $c("sub").innerHTML =
        `<b id="clock"></b>` +
        (back
          ? `마지막 접속 ${last.date} ${last.time}`
          : rp.left
            ? `오늘 ${hm(rp.left)} 남았어요`
            : "&nbsp;");
      $c("g1").innerHTML = "";
      finText("다시 시작");
      $c("other").hidden = $c("hate").hidden = $c("bank").hidden = true;
      $c("ti0").textContent = "오늘 할 일" + (back ? ` ${count(0)}` : "");
      $c("ti3").textContent = "지난 할 일" + (back ? ` ${count(3)}` : "");
      $c("ti3").parentNode.hidden = !count(3);
    }

    const p = L.timer.play;
    $c("pr").hidden = !p;
    if (p) {
      $c("nh").textContent = "노는 시간";
      $c("why").textContent = `${p.till}까지`;
      $c("big").textContent = p.t;
      $c("big").className = p.t.length > 18 ? "long" : "";
      $c("big").disabled = true;
      $c("sub").textContent = "마음 편히 놀아요. 해내고 얻은 시간이에요.";
      $c("g1").innerHTML = "";
      finText("다 놀았어요");
      $c("other").hidden = true;
      $c("hate").hidden = true;
    }

    const key = view.key || "none";
    if (currentKey && currentKey !== key) {
      const card = $c("now");
      card.classList.remove("in");
      void card.offsetWidth;
      card.classList.add("in");
    }
    currentKey = key;

    // Focus overlay
    const showFoc = Boolean(L.timer.run && x?.id === L.timer.run.id && !L.timer.peek);
    if (!showFoc) editing = null;
    $o("foc").hidden = !showFoc;
    if (showFoc) {
      focusText(L.timer.run, nowFn());
      drawRunCards(x, step);
      $o("fm").textContent = stripHttpUrls(x.m || "");
      $o("fl").innerHTML = safeHttpUrls(x.m || "")
        .map(
          (u) =>
            `<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer">${esc(u.host)} 열기</a>`,
        )
        .join("");
    }

    // Won overlay
    const w = L.timer.won;
    $o("won").hidden = !w;
    if (w) {
      $o("wa").textContent = w.done;
      $o("wb").textContent = `${w.t} ${hm(w.m)} 확보!`;
      const art = picture(w.t, 64);
      if ($o("wsa").innerHTML !== art) $o("wsa").innerHTML = art;
      const b = getBank();
      $o("wc").textContent = [w.why, b > w.m ? `모은 시간은 모두 ${hm(b)}` : ""]
        .filter(Boolean)
        .join("\n");
    }

    renderAfter();
    const anyOverlay =
      showFoc || Boolean(w) || Boolean(L.timer.aft && !L.timer.aft.peek) || Boolean(lounge);
    const ready = connected() && tState.liveMode && !unavailableTasks;
    const setting = alarm.sync(
      ready && alarm.on ? phoneView(tState, L.timer, plantCanvas.toDataURL(), today, {
        ...daily.known(),
        pass,
        done: serverAvailable && countedDay === today ? todayDone : null,
        seen: lastSeen !== null ? todayKst(lastSeen) : visitDay || null,
      }) : null,
      ready && !inUse && !greet,
    );
    ovRoot.host.toggleAttribute("data-alarm", setting);
    lockBackground(anyOverlay || rp.open || reviewing || setting);
    tick();
  }

  // ---- What waits at the end, and why it matters: both can be changed on the spot ----
  let editing = null; // { kind: "rw" | "ws", id, from, t, m, art }
  let cardsKey = "";
  // Pictures stay on this device, under the text they belong to.
  const pictures = readLocal("sonseo.art.v1", {});
  const picture = (text, size) => artOf(text, pictures[text], size);

  function drawRunCards(x, step) {
    if (editing && editing.id !== x.id) editing = null;
    const rw = L.rewards[x.id] || DEFAULT_REWARD;
    const wish = pickWish(L.wishes, x.t);
    const key = JSON.stringify([x.id, Boolean(step), rw.t, rw.m, wish, editing, pictures[rw.t], pictures[wish]]);
    // Rebuilding while typing would break Korean composition.
    if (editing?.typing || key === cardsKey) return;
    cardsKey = key;
    const card = (kind, label, text, art, reward) =>
      editing?.kind === kind
        ? editForm(kind, label)
        : `<button type="button" class="ec" data-edit="${kind}" aria-label="${label}, ${esc(text)}, 고치기"><i>${picture(art, 36)}</i><span><small>${label}</small><b class="${reward ? "rw" : ""}">${esc(text)}</b></span><em>고치기</em></button>`;
    $o("g2").innerHTML =
      card("rw", step ? "단계를 모두 끝내면" : "끝내면", `${rw.t} ${hm(rw.m)}`, rw.t, true) +
      (wish
        ? card("ws", "잊지 말아야 할 본질", wish, wish)
        : `<button type="button" class="tx" data-edit="new">잊지 말아야 할 본질 적기</button>`);
  }

  function editForm(kind, label) {
    const e = editing;
    const mins = [...new Set([15, 30, 60, e.m])].sort((a, b) => a - b);
    const cell = (value, inner, name) =>
      `<button type="button" data-art="${value}" aria-pressed="${e.art === value}" aria-label="${name}">${inner}</button>`;
    const photo = e.art.startsWith("data:");
    return (
      `<form class="ef" data-kind="${kind}"><label for="eft">${label}</label><input id="eft" class="in" maxlength="${kind === "rw" ? 40 : 80}" autocomplete="off" value="${esc(e.t)}">` +
      (kind === "rw"
        ? `<div class="ch mins">${mins.map((m) => optBtn("min", m, hm(m), m === e.m)).join("")}</div>`
        : "") +
      `<span class="q">그림</span><div class="ag">${cell("", `<small>자동</small>`, "글에 맞는 그림")}${artNames.map((n) => cell(n, artOf("", n, 32), artLabel(n))).join("")}<label aria-label="사진으로 만들기"${photo ? ' class="on"' : ""}>${photo ? artOf("", e.art, 32) : "<small>사진</small>"}<input id="efp" type="file" accept="image/*"></label></div>` +
      `<div class="er"><button type="button" class="pb sub" data-edit="off">취소</button><button type="submit" class="pb">저장</button></div></form>`
    );
  }

  // Reduces a photo to 22 by 22 dots here, so the photo itself goes nowhere.
  async function dotPhoto(file) {
    const image = await createImageBitmap(file);
    const side = Math.min(image.width, image.height);
    const canvas = Object.assign(document.createElement("canvas"), { width: 22, height: 22 });
    canvas.getContext("2d").drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 22, 22);
    return canvas.toDataURL("image/png");
  }

  function redrawCards() {
    if (editing) editing.typing = false;
    render();
  }
  $o("g2").onclick = (e) => {
    const b = e.target.closest("button");
    const x = currentView?.task;
    if (!b || !x) return;
    const d = b.dataset;
    if (d.edit === "new") return openWishes();
    if (d.edit === "off") {
      editing = null;
      return render();
    }
    if (d.edit) {
      const rw = L.rewards[x.id] || DEFAULT_REWARD;
      const t = d.edit === "rw" ? rw.t : pickWish(L.wishes, x.t);
      editing = { kind: d.edit, id: x.id, from: t, t, m: rw.m, art: pictures[t] || "" };
      redrawCards();
      $o("eft").focus();
      return;
    }
    if (!editing) return;
    if (d.min) editing.m = Number(d.min);
    else if (d.art !== undefined) editing.art = d.art;
    else return;
    redrawCards();
  };
  $o("g2").oninput = (e) => {
    if (e.target.id !== "eft" || !editing) return;
    editing.t = e.target.value;
    editing.typing = true;
  };
  $o("g2").onchange = async (e) => {
    const file = e.target.id === "efp" && e.target.files[0];
    const target = editing;
    if (!file || !target) return;
    try {
      target.art = await dotPhoto(file);
    } catch {
      return say("이 사진은 열 수 없어요");
    }
    if (editing === target) redrawCards();
  };
  $o("g2").onsubmit = (e) => {
    e.preventDefault();
    const c = editing;
    const t = c?.t.replace(/\s+/g, " ").trim();
    if (!t) return $o("eft")?.focus();
    editing = null;
    if (c.art) pictures[t] = c.art;
    else delete pictures[t];
    writeLocal("sonseo.art.v1", pictures);
    if (c.kind === "rw") {
      L.rewards[c.id] = { t, m: c.m };
      L.wants = learnWant(L.wants, t);
      queueStateChange(["rewards", "wants"]);
    } else if (t !== c.from) {
      wishBase = L.wishes.map((w) => w.t);
      L.wishes = cleanWishes(L.wishes.map((w) => (w.t === c.from ? { ...w, t } : w)));
      queueStateChange(["wishes"]);
    }
    render();
    $o("g2").querySelector(`[data-edit="${c.kind}"]`)?.focus();
  };

  // Event wiring
  $c("fin").onclick = () => {
    buzz();
    readyAudio();
    const tState = tasks.getState();
    if (tState.liveMode && (!tState.initialLoaded || tState.blocked)) {
      tasks.load();
      return;
    }
    if ($c("now").classList.contains("bk")) {
      if (lastSeen === null) return void replan.open();
      restart();
      if (overdue.count()) return overdue.open();
      render();
      scrollTo(0, 0);
      return;
    }
    if (L.timer.aft) {
      L.timer.aft.peek = false;
      queueStateChange(["timer"]);
      render();
      return;
    }
    if (L.timer.play) {
      L.timer.play = null;
      queueStateChange(["timer"]);
      render();
      return;
    }
    if (L.timer.run && L.timer.peek) {
      L.timer.peek = false;
      L.timer.run = resumeRun(L.timer.run, nowFn());
      queueStateChange(["timer"]);
      render();
      $o("fb").focus({ preventScroll: true });
      return;
    }
    L.timer.peek = false;
    const own = instead?.fin?.[1];
    if (own === "cat") return openLounge();
    if (own === "five") return startFiveMin(currentView.task.id);
    if (own && own !== "add") return own();
    if (!currentView?.task) {
      tasks.edit?.(null);
      return;
    }
    front = null;
    beginRun(currentView.task.id);
  };

  $c("other").onclick = () => {
    if (instead?.other) return instead.other[1]();
    if (!currentView?.task) return;
    pass.push(currentView.task.id);
    L.timer.last = front = null;
    render();
  };

  $c("til").onclick = (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    buzz();
    showTasks(Number(b.dataset.go));
  };

  $c("big").onclick = () => {
    if (currentView?.task) tasks.edit?.(currentView.task.id);
  };

  $o("h1").onclick = () => {
    L.timer.peek = true;
    queueStateChange(["timer"]);
    render();
    scrollTo(0, 0);
    $c("fin").focus({ preventScroll: true });
  };

  $o("h2").onclick = () => {
    L.timer.won = null;
    queueStateChange(["timer"]);
    onNavigateToday();
    render();
    scrollTo(0, 0);
    $c("fin").focus({ preventScroll: true });
  };

  $o("wk").onclick = () => {
    L.timer.won = null;
    queueStateChange(["timer"]);
    render();
    say("모은 시간에 넣었어요");
  };

  $o("wy").onclick = () => {
    const w = L.timer.won;
    if (!w) return;
    L.timer.won = null;
    openPlay(w.t, w.m);
    if (wonJob?.evId === w.evId && wonJob.pending) wonJob.spend = { t: w.t, m: w.m };
    else recordSpend(w.t, w.m);
    render();
  };

  $o("wu").onclick = undoWon;

  let ignoreDoneUntil = 0;
  $o("fd").onclick = () => {
    if (!currentView?.task || !L.timer.run || performance.now() < ignoreDoneUntil) return;
    if (showingFirst(L.timer.run, nowFn())) {
      ignoreDoneUntil = performance.now() + 600;
      delete L.timer.run.fa;
      L.timer.run.st = true;
      buzz();
      queueStateChange(["timer"]);
      render();
      $o("fb").focus({ preventScroll: true });
      return;
    }
    if (currentView.step) {
      finishCurrent(true, currentView.task, currentView.step);
      return;
    }
    const R = L.timer.run;
    const left = timed(R) ? Math.max(1000, timerRemainingMs(R, nowFn())) : 0;
    holdRun();
    L.timer.rem = null;
    L.timer.aft = {
      id: R.id,
      step: "ask",
      early: true,
      min: 30,
      did: 0,
      run: { left, dur: R.dur, five: R.five, fa: R.fa, st: R.st, min: R.min, hz: Boolean(R.hz) },
    };
    queueStateChange(["timer"]);
    render();
  };

  $o("ps1").onclick = $o("ps2").onclick = togglePause;

  $o("fin2").onclick = () => {
    if (!currentView?.task) return;
    finishCurrent(Boolean(currentView.step), currentView.task, currentView.step);
  };

  $o("more").onclick = () => {
    if (!L.timer.run) return;
    readyAudio();
    delete L.timer.run.fa;
    L.timer.run.end = nowFn() + 300_000;
    L.timer.run.dur = 300_000;
    L.timer.run.rung = false;
    queueStateChange(["timer"]);
    tick();
    $o("fs").focus({ preventScroll: true });
  };

  $o("fs").onclick = () => {
    if (!L.timer.run) return;
    const R = L.timer.run;
    const left = timerRemainingMs(R, nowFn());
    holdRun();
    L.timer.rem = null;
    L.timer.aft = {
      id: R.id,
      step: "why",
      stop: true,
      min: 30,
      run: { left, dur: R.dur, five: R.five, fa: R.fa, st: R.st, min: R.min, hz: Boolean(R.hz) },
    };
    queueStateChange(["timer"]);
    render();
  };

  $o("jot").onsubmit = async (e) => {
    e.preventDefault();
    const title = $o("ji").value.trim();
    if (!title) return;
    $o("ji").value = "";
    $o("ji").blur();
    const res = await tasks.addNoDate(title);
    $o("js").textContent = res.ok
      ? "날짜 없음에 넣었어요. 하던 일로 돌아가요."
      : "할 일로 넣지 못했어요.";
    if (!res.ok && !$o("ji").value) $o("ji").value = title;
  };

  $o("jw").onclick = async () => {
    const text = $o("ji").value.trim();
    if (!text) return $o("ji").focus();
    $o("ji").value = "";
    $o("ji").blur();
    if (!connected()) {
      $o("js").textContent = "아이디어에 적어 뒀어요. 하던 일로 돌아가요.";
      return;
    }
    if (ideaDraft?.text !== text) ideaDraft = { text, key: uuid() };
    const res = await api("/api/memos", {
      method: "POST",
      timeoutMs: 15000,
      headers: { "Idempotency-Key": ideaDraft.key },
      body: JSON.stringify({ kind: "idea", content: text }),
    });
    $o("js").textContent = res?.ok
      ? "아이디어에 적어 뒀어요. 하던 일로 돌아가요."
      : "아이디어를 저장하지 못했어요.";
    if (res?.ok) ideaDraft = null;
    else if (!$o("ji").value) $o("ji").value = text;
  };

  // Plan picker dialog
  $o("plb").onclick = () => {
    const k = PLANS.findIndex((p) => p[0] === L.plan.w && p[1] === L.plan.r);
    $o("tl").innerHTML =
      PLANS.map(
        ([w, r, note], i) =>
          `<button type="button" class="pk" role="radio" data-pl="${i}" aria-checked="${i === k}"><i></i><span><b>${planLabel({ w, r })}</b>${note ? `<span>${note}</span>` : ""}</span></button>`,
      ).join("") +
      `<button type="button" class="pk" role="radio" data-pl="own" aria-checked="${k < 0}"><i></i><span><b>직접 정하기</b>${k < 0 ? `<span>${planLabel(L.plan)}</span>` : ""}</span></button>`;
    $o("own").hidden = true;
    $o("tim").showModal();
  };
  $o("timx").onclick = () => $o("tim").close();
  const applyPlan = (w, r) => {
    L.plan = { w, r };
    L.timer.rem = null;
    const now = nowFn();
    if (L.timer.run) {
      const R = L.timer.run;
      const next = { id: R.id, at: now, ...(w ? { end: now + w * 60_000, dur: w * 60_000 } : {}) };
      L.timer.ms[R.id] = (L.timer.ms[R.id] || 0) + runElapsedMs(R, now);
      L.timer.run = R.hz ? pauseRun(next, now) : next;
    }
    $o("tim").close();
    queueStateChange(["plan", "timer"]);
    render();
  };
  $o("tl").onclick = (e) => {
    const b = e.target.closest("[data-pl]");
    if (!b) return;
    if (b.dataset.pl !== "own") {
      const p = PLANS[Number(b.dataset.pl)];
      return applyPlan(p[0], p[1]);
    }
    $o("tl").querySelectorAll(".pk").forEach((q) => q.setAttribute("aria-checked", String(q === b)));
    $o("own").hidden = false;
    $o("ow").value = String(L.plan.w || 25);
    $o("or").value = String(L.plan.r || 5);
    $o("ow").focus();
  };
  $o("own").onsubmit = (e) => {
    e.preventDefault();
    applyPlan(
      Math.min(180, Math.max(1, Math.round(Number($o("ow").value) || 25))),
      Math.min(60, Math.max(1, Math.round(Number($o("or").value) || 5))),
    );
  };

  // After timer clicks
  $o("ab").oninput = (e) => {
    const a = L.timer.aft;
    if (!a) return;
    if (e.target.id === "ay") a.txt = e.target.value;
    if (e.target.id === "am") {
      const v = Math.round(Number(e.target.value));
      if (v > 0) {
        a.min = Math.min(180, v);
        $o("ag").textContent = `${a.min}분 시작`;
        $o("ab").querySelectorAll("[data-mn]").forEach((b) =>
          b.setAttribute("aria-pressed", String(Number(b.dataset.mn) === a.min)),
        );
      }
    }
  };

  $o("ab").onclick = (e) => {
    const b = e.target.closest("button");
    if (b && lounge && !L.timer.aft) return b.dataset.af === "next" ? openLounge() : closeLounge();
    if (!b || !L.timer.aft) return;
    ovRoot.activeElement?.blur?.();
    const a = L.timer.aft;
    const d = b.dataset;
    if (d.why !== undefined) {
      a.why = a.why === Number(d.why) ? null : Number(d.why);
      renderAfter();
      $o("ab").querySelector(`[data-why="${d.why}"]`)?.focus();
      return;
    }
    if (d.mn !== undefined) {
      a.min = Number(d.mn);
      renderAfter();
      $o("ab").querySelector(`[data-mn="${d.mn}"]`)?.focus();
      return;
    }
    if (d.do !== undefined) {
      a.doing = a.doing === Number(d.do) ? null : Number(d.do);
      queueStateChange(["timer"]);
      renderAfter();
      tick();
      $o("ab").querySelector(`[data-do="${d.do}"]`)?.focus();
      return;
    }
    const resume = (addMin = 0) => {
      const R = a.run || {};
      const now = nowFn();
      const addMs = addMin * 60_000;
      const left = (R.left || 0) + addMs;
      L.timer.aft = null;
      L.timer.rem = null;
      beginRun(a.id);
      L.timer.run = {
        id: a.id,
        at: now,
        ...(R.five && !addMin ? { five: true, fa: R.fa, st: R.st } : {}),
        ...(R.min ? { min: R.min } : {}),
        ...(left
          ? { end: now + left, dur: (R.dur || 0) + addMs }
          : R.five
            ? { end: now, dur: R.dur, rung: true }
            : {}),
      };
      if (addMin && !R.dur) L.timer.run.min = addMin;
      if (R.hz && !addMin) L.timer.run = pauseRun(L.timer.run, now);
      queueStateChange(["timer"]);
      render();
    };
    if (d.ad !== undefined) {
      readyAudio();
      if (a.early) return resume(Number(d.ad));
      L.timer.aft = null;
      L.timer.rem = null;
      return beginRun(a.id, Number(d.ad));
    }
    if (d.af === "back") return resume();
    if (d.af === "quit") {
      noteReason(a);
      if (a.run?.five) endFive("incomplete", reasonText(a));
      const R = a.run || {};
      L.timer.aft = null;
      L.timer.last = a.id;
      L.timer.rem = !R.five && R.left > 0 ? { id: a.id, ms: R.left, dur: R.dur, min: R.min } : null;
      queueStateChange(["timer"]);
      render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
      return;
    }
    if (d.af === "ah") {
      stopCatVideo();
      a.peek = true;
      queueStateChange(["timer"]);
      render();
      scrollTo(0, 0);
      $c("fin").focus({ preventScroll: true });
      return;
    }
    if (d.af === "yes") {
      if (a.run?.five) endFive("completed");
      const target = liveTasks(tasks.getState().items).find((item) => item.id === a.id);
      const tState = tasks.getState();
      const step = pickCurrent({ items: tState.items, chk: tState.chk, runId: a.id, stepsMap: L.timer.steps }).step;
      L.timer.aft = null;
      L.timer.peek = false;
      finishCurrent(Boolean(step), target, step);
      if (step) beginRun(a.id);
      return;
    }
    if (d.af === "why") {
      a.step = "why";
      renderAfter();
      return;
    }
    if (d.af === "how") {
      noteReason(a);
      a.step = "how";
      renderAfter();
      return;
    }
    if (d.af === "late") {
      noteReason(a);
      if (a.run?.five) endFive("incomplete", reasonText(a));
      const target = liveTasks(tasks.getState().items).find((item) => item.id === a.id);
      postponeTask(target);
      return;
    }
    if (d.af === "rest") {
      readyAudio();
      stopCatVideo();
      a.step = "rest";
      if (!a.end) {
        a.dur = (L.plan.r || 10) * 60_000;
        a.end = nowFn() + a.dur;
        a.rung = false;
      }
      queueStateChange(["timer"]);
      renderAfter();
      tick();
      return;
    }
    if (d.af === "cat") {
      a.vid = nextVideoIndex(a.vid);
      a.step = "cat";
      videoTried = new Set([a.vid]);
      videoFailed = false;
      videoActive = true;
      videoStatusText = "영상이 끝나면 여기서 멈춰요.";
      videoIframe = null;
      afterKey = "";
      queueStateChange(["timer"]);
      renderAfter();
      tick();
      return;
    }
    if (d.af === "kit") {
      const restId = a.id;
      stopCatVideo();
      if (a.step === "cat") renderCatBox(a);
      const restoreRest = () => {
        if (L.timer.aft) {
          L.timer.aft.peek = false;
          render();
        }
      };
      startFiveMin(restId, restoreRest);
      return;
    }
    if (d.af === "go") {
      readyAudio();
      stopCatVideo();
      L.timer.aft = null;
      L.timer.rem = null;
      beginRun(a.id, a.min);
    }
  };

  // Hate dialog
  const optBtn = (k, v, label, on) =>
    `<button type="button" data-${k}="${esc(v)}" aria-pressed="${on}">${esc(label)}</button>`;

  function renderNoForm() {
    const t = tidy($o("wt").value);
    const kind = wantOf(t);
    $o("wca").innerHTML = WANTS.map(([w, , rows]) => `<button type="button" data-pick="${w}" aria-pressed="${w === kind}">${wantSvg(rows)}${w}</button>`).join("");
    // What was typed before stays one press away.
    $o("wch").innerHTML = L.wants.filter((w) => !WANTS.some(([name]) => name === w)).map((w) => optBtn("pick", w, w, w === t)).join("");
    $o("wmh").innerHTML = [15, 30, 60].map((m, i) => `<button type="button" data-len="${m}" aria-pressed="${m === wantMin}">${"<i></i>".repeat(i + 1)}${hm(m)}</button>`).join("");
    $o("nog").textContent = t ? `${t} ${hm(wantMin)} 걸고 실행하기` : "실행하기";
    $o("nog").disabled = !t;
  }
  function renderUseForm() {
    const bank = getBank();
    const t = tidy($o("ut").value);
    $o("uch").innerHTML = L.wants.map((w) => optBtn("pick", w, w, w === t)).join("");
    const choices = [...new Set([15, 30, 60, bank])].filter((m) => m > 0 && m <= bank).sort((a, b) => a - b);
    if (choices.length && !choices.includes(useMin)) useMin = choices[0];
    $o("umh").innerHTML = choices.map((m) => optBtn("len", m, hm(m), m === useMin)).join("");
    $o("usg").textContent = t && bank > 0 ? `${t} ${hm(useMin)} 쓰기` : "쓰기";
    $o("usg").disabled = !t || bank <= 0;
  }

  let firstTarget;
  $c("hate").onclick = () => {
    if (instead?.hate) return instead.hate[1]();
    const x = currentView?.task;
    if (!x) return;
    const left = getPostponeLeft();
    $o("skip").disabled = !left;
    $o("skn").textContent = left
      ? `내일로 옮겨요. 오늘 ${left}번 남음`
      : connected() && !serverAvailable
        ? "횟수를 확인할 수 없어요"
        : "오늘은 3번 다 썼어요";
    const rw = L.rewards[x.id];
    $o("wt").value = rw?.t || "";
    wantMin = rw?.m || 30;
    renderNoForm();
    $o("pick").hidden = false;
    $o("nof").hidden = true;
    targetFirst(currentView);
    showAsking(false);
    $o("fsp").hidden = true;
    $o("noh").textContent = "하기 싫어";
    $o("okt").textContent = "괜찮아!";
    $o("no").showModal();
    $o("lazy").focus();
  };
  $o("nox").onclick = () => $o("no").close();
  $o("want").onclick = () => {
    $o("pick").hidden = true;
    $o("nof").hidden = false;
    $o("okt").textContent = "같이 걸자!";
    $o("wt").focus();
  };
  $o("prev").onclick = () => {
    $o("nof").hidden = true;
    $o("pick").hidden = false;
    $o("okt").textContent = "괜찮아!";
    $o("want").focus();
  };
  $o("again").onclick = () => {
    $o("no").close();
    onNavigateRecovery();
  };
  $o("lazy").onclick = () => {
    $o("no").close();
    startFiveMin(firstTarget.id);
  };

  function editFirst(editing) {
    $o("fsv").hidden = editing;
    $o("fse").hidden = !editing;
    $o("fst").hidden = editing;
    $o("fsg").disabled = editing && !$o("fsi").value.trim();
    if (editing) {
      $o("fsi").focus();
      $o("fsi").select();
    } else $o("fsa").focus();
  }

  function targetFirst(view) {
    const { task, step, key } = view;
    firstTarget = { id: task.id, key, title: step?.t ?? task.t, of: step ? task.t : "" };
  }

  // The owner asks an AI outside the app, which splits the task into subtasks. The app
  // only copies the words and reads the tasks again when the owner comes back.
  const ASK_WAIT = 30 * 60_000;
  let asking = false;
  let asked = null;
  let fetching = false;
  function showAsking(on) {
    asking = on;
    $o("fsp").classList.toggle("asking", on);
    $o("fsr").hidden = !on;
    $o("fsh").textContent = "";
    $o("fsg").textContent = on ? "지피티 열기" : "이것만 하기";
    $o("fsm").textContent = on ? "다시 복사" : "AI에게 부탁하기";
    $o("fsm").hidden = !connected();
    $o("fsc").textContent = on ? "다시 불러오기" : "내가 정하기";
  }
  async function askAi() {
    const x = liveTasks(tasks.getState().items).find((t) => t.id === firstTarget.id);
    if (!x) return $o("no").close();
    const { of, title } = firstTarget;
    asked = { id: x.id, at: nowFn(), had: x.sub.map((s) => s.id) };
    const text = splitPrompt({
      title: x.t,
      step: of ? title : "",
      others: x.sub.map((s) => s.t).filter((t) => !of || t !== title),
      rank: x.rank,
      date: x.d,
    });
    showAsking(true);
    $o("fsq").textContent = x.t;
    $o("fsr").textContent = text;
    let copied = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      copied = false;
    }
    if (!asking) return;
    $o("fsa").textContent = copied ? "프롬프트를 복사했어요" : "아래 글을 복사해 주세요";
    $o("fsh").textContent = "지피티에 붙여 넣고 돌아오면 먼저 할 것이 여기에 떠요.";
    $o("fsa").focus();
  }
  async function fetchSplit() {
    if (!asked || fetching) return;
    const { id } = asked;
    const showing = () => $o("no").open && !$o("fsp").hidden && $o("fse").hidden && firstTarget.id === id;
    if (nowFn() - asked.at > ASK_WAIT && !(showing() && asking)) return void (asked = null);
    fetching = true;
    if (showing() && asking) $o("fsh").textContent = "불러오는 중이에요.";
    try {
      await tasks.load();
    } finally {
      fetching = false;
    }
    if (asked?.id !== id) return;
    const state = tasks.getState();
    const x = liveTasks(state.items).find((t) => t.id === id);
    const added = !state.blocked && x ? x.sub.filter((s) => !asked.had.includes(s.id)).length : 0;
    // The AI may still be adding, so the next return reads again.
    if (added) asked.had = x.sub.map((s) => s.id);
    if (!showing()) return;
    if (added && currentView?.task?.id === id) {
      targetFirst(currentView);
      suggestFirst();
      $o("fsh").textContent = `하위 할 일 ${added}개가 추가됐어요. 이것부터 하면 돼요.`;
    } else if (asking) {
      $o("fsh").textContent = state.blocked
        ? "할 일을 불러오지 못했어요. 잠시 뒤에 다시 불러와 주세요."
        : x
          ? "아직 추가된 게 없어요. 지피티가 다 했는지 보고 다시 불러와 주세요."
          : "이 할 일을 찾지 못했어요. 끝냈거나 지워졌을 수 있어요.";
    }
  }

  function suggestFirst() {
    const { title, of } = firstTarget;
    showAsking(false);
    $o("pick").hidden = true;
    $o("fsp").hidden = false;
    $o("noh").textContent = "작은 첫 행동";
    $o("fsq").textContent = of || title;
    $o("fsa").textContent = $o("fsi").value = firstStep(L.firsts, title, Boolean(of)) || "필요한 것만 꺼내 놓기";
    editFirst(false);
  }

  $o("how1").onclick = suggestFirst;
  $o("fsm").onclick = askAi;
  $o("fsc").onclick = () => {
    if (asking) return fetchSplit();
    $o("fsh").textContent = "";
    editFirst(true);
  };
  $o("fsi").oninput = () => { $o("fsg").disabled = !$o("fsi").value.trim(); };
  $o("fsb").onclick = () => {
    if (asking || !$o("fse").hidden) return suggestFirst();
    $o("fsp").hidden = true;
    $o("pick").hidden = false;
    $o("noh").textContent = "하기 싫어";
    $o("how1").focus();
  };
  $o("fsp").onsubmit = (e) => {
    e.preventDefault();
    if (asking) {
      window.open("https://chatgpt.com/", "_blank", "noopener");
      return;
    }
    const { id, key, title } = firstTarget;
    const suggestion = $o("fsa").textContent;
    const action = $o("fse").hidden ? suggestion : cleanFirst($o("fsi").value);
    if (!action) return;
    if (action !== suggestion && title.trim() && title.length <= 100) {
      L.firsts = putFirst(L.firsts, title, action);
      queueStateChange(["firsts"]);
    }
    $o("no").close();
    startFiveMin(id, null, { k: key, t: action });
  };
  $o("skip").onclick = () => {
    $o("no").close();
    postponeTask(currentView?.task);
  };
  $o("wt").oninput = renderNoForm;
  $o("no").onclick = (e) => {
    const b = e.target.closest("[data-pick],[data-len]");
    if (!b) return;
    if (b.dataset.pick) $o("wt").value = b.dataset.pick;
    else wantMin = Number(b.dataset.len);
    renderNoForm();
  };
  $o("nof").onsubmit = (e) => {
    e.preventDefault();
    const x = currentView?.task;
    if (!x) return;
    const t = tidy($o("wt").value);
    if (t) {
      L.rewards[x.id] = { t: t.slice(0, 40), m: wantMin };
      L.wants = learnWant(L.wants, t.slice(0, 40));
      queueStateChange(["rewards", "wants"]);
    }
    $o("no").close();
    beginRun(x.id);
  };

  // Use bank dialog
  $c("bank").onclick = () => {
    const bank = getBank();
    if (bank <= 0) return;
    $o("ut").value = L.wants[0] || "";
    useMin = Math.min(30, bank);
    renderUseForm();
    $o("use").showModal();
  };
  $o("usx").onclick = () => $o("use").close();
  $o("ut").oninput = renderUseForm;
  $o("use").onclick = (e) => {
    const b = e.target.closest("[data-pick],[data-len]");
    if (!b) return;
    if (b.dataset.pick) $o("ut").value = b.dataset.pick;
    else useMin = Number(b.dataset.len);
    renderUseForm();
  };
  $o("usf").onsubmit = async (e) => {
    e.preventDefault();
    const t = tidy($o("ut").value);
    if (!t || useMin > getBank()) return;
    L.wants = learnWant(L.wants, t.slice(0, 40));
    openPlay(t.slice(0, 40), useMin);
    await recordSpend(t.slice(0, 40), useMin);
    queueStateChange(["wants", "timer"]);
    $o("use").close();
    render();
  };

  $o("cx").onclick = () => {
    const fn = countCancel;
    countCancel = null;
    $o("cnt").close();
    fn?.();
  };
  $o("cnt").onclose = () => clearTimeout(countdownTimer);

  // Garden, forest and mountain: their file is read the first time they are opened.
  let garden = null;
  async function openGarden() {
    try {
      const { mountGarden } = await import("./garden-board.js");
      garden ||= mountGarden($o("gar"), {
        getToday: () => todayKst(nowFn()),
        getStats: (today) => ({ done: getDoneToday(), left: todayTopTasks(tasks.getState().items, today).length }),
        load: async (today) => {
          if (!connected()) return [];
          const res = await api(`/api/now?from=${gardenQueryFrom(today)}&to=${today}`, { timeoutMs: 15000 });
          return res?.ok && res.data?.ok && Array.isArray(res.data.days) ? res.data.days : null;
        },
      });
    } catch {
      return say("정원을 열지 못했어요. 잠시 뒤에 다시 눌러 주세요");
    }
    await garden.open();
  }
  $c("pl").onclick = openGarden;
  $c("openChat").onclick = () => onNavigateChat();

  // Wishes dialog (isolated draft state, safe for IME composition)
  function ensureWishTail() {
    if (wishDraft.length < MAX_WISHES && wishDraft.at(-1)?.t !== "") {
      wishDraft.push({ t: "", w: [] });
    }
  }
  function addWishWords(i, value) {
    const row = wishDraft[i];
    if (!row) return;
    for (const raw of String(value || "").split(/[\s,]+/)) {
      const k = raw.trim().slice(0, 20);
      if (k && !row.w.includes(k) && row.w.length < 20) row.w.push(k);
    }
  }
  function wishRowsHtml() {
    return wishDraft
      .map(
        (w, i) =>
          `<div class="wt2"><textarea data-wt="${i}" class="${w.t ? "" : "e"}" maxlength="80" aria-label="${i + 1}번째 문구" placeholder="${i ? "하나 더 적기" : "예: 다 끝내고 바다 보면서 쉬기"}">${esc(w.t)}</textarea>${
            w.t
              ? `<div class="wc">${w.w
                  .map(
                    (k, j) =>
                      `<button type="button" data-wx="${i},${j}" aria-label="${esc(k)} 지우기">${esc(k)} ✕</button>`,
                  )
                  .join("")}<input data-wa="${i}" maxlength="20" autocomplete="off" aria-label="이 문구가 나올 단어" placeholder="단어 더하기"></div>${
                  w.w.length ? "" : "<small>단어를 적어야 할 일에 보여요.</small>"
                }`
              : ""
          }</div>`,
      )
      .join("");
  }
  function renderWishes() {
    $o("wl").innerHTML = wishRowsHtml();
  }
  // Replacing the textarea would break Korean composition, so only change what is around it.
  function refreshWishRow(idx) {
    const fresh = document.createElement("div");
    fresh.innerHTML = wishRowsHtml();
    const next = [...fresh.children];
    const list = $o("wl");
    const area = list.children[idx].querySelector("textarea");
    area.className = next[idx].querySelector("textarea").className;
    while (area.nextSibling) area.nextSibling.remove();
    area.after(...[...next[idx].childNodes].slice(1));
    list.append(...next.slice(list.children.length));
  }
  function collectWishWords() {
    $o("wl").querySelectorAll("[data-wa]").forEach((q) => addWishWords(Number(q.dataset.wa), q.value));
  }
  function openWishes() {
    wishDraft = (Array.isArray(L.wishes) ? L.wishes : []).map((w) => ({
      t: String(w.t || ""),
      w: Array.isArray(w.w) ? [...w.w] : [],
    }));
    wishBase = wishDraft.map((w) => w.t);
    ensureWishTail();
    renderWishes();
    $o("wis").showModal();
    $o("wis").scrollTop = 0;
    $o("h5").focus();
  }
  $c("g1").onclick = (e) => {
    if (e.target.closest("#wg")) openWishes();
  };
  $o("h5").onclick = () => $o("wis").close();
  $o("wl").oninput = (e) => {
    const i = e.target.dataset.wt;
    if (i === undefined) return;
    const idx = Number(i);
    const was = Boolean(wishDraft[idx].t);
    wishDraft[idx].t = e.target.value.replace(/\s+/g, " ").trimStart();
    if (was !== Boolean(wishDraft[idx].t)) {
      ensureWishTail();
      refreshWishRow(idx);
    }
  };
  $o("wl").addEventListener("keydown", (e) => {
    const i = e.target.dataset.wa;
    if (i !== undefined && (e.key === "Enter" || e.key === "," || e.key === " ") && !e.isComposing) {
      e.preventDefault();
      collectWishWords();
      renderWishes();
      $o("wl").querySelector(`[data-wa="${i}"]`)?.focus();
    }
  });
  $o("wl").onclick = (e) => {
    const b = e.target.closest("[data-wx]");
    if (!b) return;
    const [i, j] = b.dataset.wx.split(",").map(Number);
    collectWishWords();
    wishDraft[i]?.w.splice(j, 1);
    renderWishes();
  };
  $o("wif").onsubmit = (e) => {
    e.preventDefault();
    collectWishWords();
    L.wishes = cleanWishes(wishDraft);
    queueStateChange(["wishes"]);
    $o("wis").close();
    render();
  };

  window.addEventListener?.("message", onYoutubeMessage);
  window.addEventListener?.("resize", () => {
    garden?.draw();
  });

  // Timers & lifecycle
  const interval = setInterval(() => {
    tick();
  }, 500);
  const minuteInterval = setInterval(() => {
    if (shownDay !== todayKst(nowFn())) {
      shownDay = todayKst(nowFn());
      serverDoneToday = 0;
      serverPostponed = 0;
      refreshFromServer();
      daily.load();
    }
    render();
  }, 60_000);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      awayAt = nowFn();
      front = null;
      return;
    }
    if (awayAt && nowFn() - awayAt > 5000 && L.timer.run && !L.timer.run.hz) {
      $o("back").hidden = false;
    }
    visit();
    refreshFromServer();
    daily.load();
    fetchSplit();
  });

  // An app left open counts as opened again on the first touch of another day.
  document.addEventListener("pointerdown", () => {
    if (visitDay && visitDay !== todayKst(nowFn())) visit();
  });

  window.addEventListener?.("online", () => {
    visit();
    refreshFromServer();
  });

  tasks.subscribe(() => {
    checkMissingRunningTask();
    render();
  });

  onDayStart(getDayStart());
  tasks.replan.refresh();
  render();
  visit();
  if (connected()) refreshFromServer();

  return {
    saveDayStart,
    showToday: render,
    askEnergy: daily.ask,
    refresh() {
      visit();
      daily.load();
      return refreshFromServer();
    },
    startFiveMin,
    openGarden,
    openWishes,
    dayStats: () => ({ done: getDoneToday(), left: todayTopTasks(tasks.getState().items, todayKst(nowFn())).length }),
    currentTask: () => currentView?.task?.id ?? null,
    onTasksComplete,
    setWeather(kind) {
      weather = kind;
      render();
    },
    destroy() {
      replan.destroy();
      daily.destroy();
      sky.destroy();
      clearInterval(interval);
      clearInterval(minuteInterval);
      clearTimeout(countdownTimer);
      clearTimeout(toastTimer);
      clearTimeout(flushTimer);
      stopCatVideo();
      window.removeEventListener?.("message", onYoutubeMessage);
    },
  };
}
