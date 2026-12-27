// The '하기 싫어' window: a reward to bet on, and one small first step.
import { WANTS, wantOf, wantSvg } from "./pixel-ui.js";
import {
  hm,
  learnWant,
  liveTasks,
  firstStep,
  splitPrompt,
  cleanFirst,
  putFirst,
  tidy,
} from "./now-model.js";
import { optBtn } from "./now-html.js";

export function addHate(hub) {
  const { tasks, onNavigateRecovery, nowFn, connected, $c, $o } = hub;
  Object.assign(hub, { fetchSplit });

  let wantMin = 30;

  // Hate dialog
  function renderNoForm() {
    const t = tidy($o("wt").value);
    const kind = wantOf(t);
    $o("wca").innerHTML = WANTS.map(([w, , rows]) => `<button type="button" data-pick="${w}" aria-pressed="${w === kind}">${wantSvg(rows)}${w}</button>`).join("");
    // What was typed before stays one press away.
    $o("wch").innerHTML = hub.L.wants.filter((w) => !WANTS.some(([name]) => name === w)).map((w) => optBtn("pick", w, w, w === t)).join("");
    $o("wmh").innerHTML = [15, 30, 60].map((m, i) => `<button type="button" data-len="${m}" aria-pressed="${m === wantMin}">${"<i></i>".repeat(i + 1)}${hm(m)}</button>`).join("");
    $o("nog").textContent = t ? `${t} ${hm(wantMin)} 걸고 실행하기` : "실행하기";
    $o("nog").disabled = !t;
  }

  let firstTarget;
  $c("hate").onclick = () => {
    if (hub.instead?.hate) return hub.instead.hate[1]();
    const x = hub.currentView?.task;
    if (!x) return;
    const left = hub.getPostponeLeft();
    $o("skip").disabled = !left;
    $o("skn").textContent = left
      ? `내일로 옮겨요. 오늘 ${left}번 남음`
      : connected() && !hub.serverAvailable
        ? "횟수를 확인할 수 없어요"
        : "오늘은 3번 다 썼어요";
    const rw = hub.L.rewards[x.id];
    $o("wt").value = rw?.t || "";
    wantMin = rw?.m || 30;
    renderNoForm();
    $o("pick").hidden = false;
    $o("nof").hidden = true;
    targetFirst(hub.currentView);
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
    hub.startFiveMin(firstTarget.id);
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
    if (added && hub.currentView?.task?.id === id) {
      targetFirst(hub.currentView);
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
    $o("fsa").textContent = $o("fsi").value = firstStep(hub.L.firsts, title, Boolean(of)) || "필요한 것만 꺼내 놓기";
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
      hub.L.firsts = putFirst(hub.L.firsts, title, action);
      hub.queueStateChange(["firsts"]);
    }
    $o("no").close();
    hub.startFiveMin(id, null, { k: key, t: action });
  };
  $o("skip").onclick = () => {
    $o("no").close();
    hub.postponeTask(hub.currentView?.task);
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
    const x = hub.currentView?.task;
    if (!x) return;
    const t = tidy($o("wt").value);
    if (t) {
      hub.L.rewards[x.id] = { t: t.slice(0, 40), m: wantMin };
      hub.L.wants = learnWant(hub.L.wants, t.slice(0, 40));
      hub.queueStateChange(["rewards", "wants"]);
    }
    $o("no").close();
    hub.beginRun(x.id);
  };
}
