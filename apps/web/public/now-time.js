// Two small windows: how long to work, and how to spend the saved time.
import { PLANS, hm, learnWant, planLabel, tidy, pauseRun, runElapsedMs } from "./now-model.js";
import { optBtn } from "./now-html.js";

export function addTime(hub) {
  const { nowFn, $c, $o } = hub;

  let useMin = 30;

  // Plan picker dialog
  $o("plb").onclick = () => {
    const k = PLANS.findIndex((p) => p[0] === hub.L.plan.w && p[1] === hub.L.plan.r);
    $o("tl").innerHTML =
      PLANS.map(
        ([w, r, note], i) =>
          `<button type="button" class="pk" role="radio" data-pl="${i}" aria-checked="${i === k}"><i></i><span><b>${planLabel({ w, r })}</b>${note ? `<span>${note}</span>` : ""}</span></button>`,
      ).join("") +
      `<button type="button" class="pk" role="radio" data-pl="own" aria-checked="${k < 0}"><i></i><span><b>직접 정하기</b>${k < 0 ? `<span>${planLabel(hub.L.plan)}</span>` : ""}</span></button>`;
    $o("own").hidden = true;
    $o("tim").showModal();
  };
  $o("timx").onclick = () => $o("tim").close();
  const applyPlan = (w, r) => {
    hub.L.plan = { w, r };
    hub.L.timer.rem = null;
    const now = nowFn();
    if (hub.L.timer.run) {
      const R = hub.L.timer.run;
      const next = { id: R.id, at: now, ...(w ? { end: now + w * 60_000, dur: w * 60_000 } : {}) };
      hub.L.timer.ms[R.id] = (hub.L.timer.ms[R.id] || 0) + runElapsedMs(R, now);
      hub.L.timer.run = R.hz ? pauseRun(next, now) : next;
    }
    $o("tim").close();
    hub.queueStateChange(["plan", "timer"]);
    hub.render();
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
    $o("ow").value = String(hub.L.plan.w || 25);
    $o("or").value = String(hub.L.plan.r || 5);
    $o("ow").focus();
  };
  $o("own").onsubmit = (e) => {
    e.preventDefault();
    applyPlan(
      Math.min(180, Math.max(1, Math.round(Number($o("ow").value) || 25))),
      Math.min(60, Math.max(1, Math.round(Number($o("or").value) || 5))),
    );
  };
  function renderUseForm() {
    const bank = hub.getBank();
    const t = tidy($o("ut").value);
    $o("uch").innerHTML = hub.L.wants.map((w) => optBtn("pick", w, w, w === t)).join("");
    const choices = [...new Set([15, 30, 60, bank])].filter((m) => m > 0 && m <= bank).sort((a, b) => a - b);
    if (choices.length && !choices.includes(useMin)) useMin = choices[0];
    $o("umh").innerHTML = choices.map((m) => optBtn("len", m, hm(m), m === useMin)).join("");
    $o("usg").textContent = t && bank > 0 ? `${t} ${hm(useMin)} 쓰기` : "쓰기";
    $o("usg").disabled = !t || bank <= 0;
  }

  // Use bank dialog
  $c("bank").onclick = () => {
    const bank = hub.getBank();
    if (bank <= 0) return;
    $o("ut").value = hub.L.wants[0] || "";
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
    if (!t || useMin > hub.getBank()) return;
    hub.L.wants = learnWant(hub.L.wants, t.slice(0, 40));
    hub.openPlay(t.slice(0, 40), useMin);
    await hub.recordSpend(t.slice(0, 40), useMin);
    hub.queueStateChange(["wants", "timer"]);
    $o("use").close();
    hub.render();
  };
}
