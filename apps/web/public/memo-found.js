// Finding things to do in a memo, and putting them in.
import { bare } from "./memo-media.js";
import { isPlan, unsettled, when } from "./memo-model.js";
import { LONG } from "./memo-write.js";
import { esc } from "./now-model.js";

export function addFound(hub) {
  const { $, connected, nowFn, onRegistered } = hub;

  let found = [];

  const left = () => unsettled(found, nowFn());
  async function loadFound() {
    if (!connected()) return false;
    const r = await hub.call("/api/proactive/candidates", "GET");
    if (!r.ok) return false;
    found = r.data.candidates || [];
    if (!hub.open) hub.render();
    if ($("fs").open) drawFound();
    return true;
  }
  let looking = false;
  // From a memo it reads what is saved, so that comes first.
  async function findIn(t) {
    if (t.id === "mb") return search(bare(hub.written()).trim() || $("mt").value.trim(), null);
    if (!(await hub.finish())) return;
    hub.drawOne();
    const m = hub.get(hub.open);
    search(bare(m.content).trim() || m.title || "", m.id);
  }
  async function search(text, id) {
    if (looking) return;
    if (!text) return hub.say("글을 먼저 적어 주세요");
    if (!connected()) return hub.say("연결되면 할 일을 찾을 수 있어요");
    looking = true;
    hub.say("약속과 할 일을 찾고 있어요");
    const r = await hub.call("/api/proactive/extract/memo", "POST", { source_access_approved: true, text, memo_id: id });
    looking = false;
    if (!r.ok) return hub.say(r.status === 413 ? LONG : r.data.message || "찾지 못했어요. 잠시 뒤에 다시 눌러 주세요");
    const next = r.data.candidates;
    if (!next.length) return hub.say("약속이나 할 일을 찾지 못했어요");
    found = [...next, ...found.filter((c) => !next.some((n) => n.id === c.id))];
    // Only what this text held, not everything still waiting.
    only = new Set(next.map((c) => c.id));
    $("cmsg").hidden = true;
    showFound();
  }
  let only = null;
  let picked = null;
  const busy = new Set();
  const listed = () => left().filter((c) => !only || only.has(c.id));
  function showFound() {
    $("fsm").textContent = "";
    drawFound();
    $("fs").showModal();
  }
  $("left").onclick = () => {
    only = null;
    showFound();
  };
  function state(c) {
    if (c.review_status === "pending") return { text: `${isPlan(c) ? "약속" : "할 일"}, ${when(c)}${c.due_date_kst && !c.due_time_kst ? ", 시간 없음" : ""}`, put: "넣기" };
    const reg = c.registration;
    if (reg.state === "waiting") return { text: `넣기 전이에요, ${when(c)}`, put: "넣기", bad: true };
    if (reg.state === "none") return { text: "넣지 못했어요", put: reg.can_retry && "다시 넣기", bad: true };
    return { text: "들어갔는지 몰라요. 할 일과 캘린더를 봐 주세요", put: reg.can_retry && "없으면 넣기", bad: true };
  }
  function drawFound() {
    const list = listed();
    if (!list.length) {
      if ($("fs").open) $("fs").close();
      return;
    }
    $("fsh").textContent = `찾은 것 ${list.length}`;
    $("fsl").innerHTML = list
      .map((c) => {
        const s = state(c);
        const wait = busy.has(c.id) ? " disabled" : "";
        return `<div class="fd ${isPlan(c) ? "plan" : "task"}" data-id="${esc(c.id)}"><button type="button" class="ft" data-a="edit"${c.review_status === "pending" ? wait : " disabled"}><b>${esc(c.title)}</b><small${s.bad ? ' class="bad"' : ""}>${esc(s.text)}</small></button>${s.put ? `<button type="button" class="pb" data-a="put"${wait}>${busy.has(c.id) ? "넣는 중" : s.put}</button>` : ""}<button type="button" class="tx" data-a="no"${wait}>${s.bad ? "닫기" : "빼기"}</button></div>`;
      })
      .join("");
  }
  const review = (id, body) => hub.call(`/api/proactive/candidates/${encodeURIComponent(id)}/review`, "POST", body);
  $("fsl").onclick = (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    const c = found.find((x) => x.id === e.target.closest(".fd")?.dataset.id);
    if (!a || !c) return;
    if (a === "edit") return openEdit(c);
    if (a === "put") return put(c);
    drop(c);
  };
  async function drop(c) {
    if (c.review_status !== "pending") {
      found = found.filter((x) => x !== c);
      return finishFound();
    }
    busy.add(c.id);
    drawFound();
    const r = await review(c.id, { decision: "reject" });
    busy.delete(c.id);
    if (r.ok) found = found.filter((x) => x !== c);
    else $("fsm").textContent = "빼지 못했어요. 다시 눌러 주세요";
    finishFound();
  }
  function finishFound(text) {
    const more = listed().length;
    drawFound();
    if (!hub.open) hub.render();
    if (more) $("fsm").textContent = text || $("fsm").textContent;
    else hub.say(text || "다 정리했어요");
  }
  async function put(c) {
    if (busy.has(c.id)) return;
    busy.add(c.id);
    $("fsm").textContent = "";
    drawFound();
    const plan = isPlan(c);
    const r =
      c.review_status === "pending"
        ? await review(c.id, {
            decision: "approve", register: true, title: c.title, due_date_kst: c.due_date_kst || "", due_time_kst: c.due_time_kst || "",
            // An event without a time cannot go on the calendar, so it waits as a task.
            candidate_type: plan ? "schedule_candidate" : "task_candidate",
          })
        : c.registration.state === "waiting"
          ? await hub.call(`/api/approvals/${encodeURIComponent(c.approved_approval_id)}/approve`, "POST")
          : await review(c.id, { decision: "retry" });
    busy.delete(c.id);
    const done = () => {
      found = found.filter((x) => x.id !== c.id);
      finishFound(plan ? `${c.title}, 캘린더에 넣었어요` : c.due_date_kst && c.due_time_kst ? `${c.title}, ${when(c)}에 넣었어요` : `${c.title}, 시간 잡을 일에 넣었어요`);
      onRegistered();
    };
    if (r.ok) return done();
    // The list says what the server really knows. It never sends again by itself.
    const sure = await loadFound();
    const now = sure && found.find((x) => x.id === c.id);
    if (now && !left().includes(now)) return done();
    $("fsm").textContent = now?.review_status === "pending" ? "아직 넣지 못했어요. 다시 눌러 주세요" : "넣었는지 확인하지 못했어요. 목록의 표시를 봐 주세요";
    drawFound();
  }
  let kind = "";
  const drawKind = () => {
    for (const b of $("fek").children) b.setAttribute("aria-pressed", String(b.dataset.k === kind));
  };
  function openEdit(c) {
    picked = c;
    $("fet").value = c.title;
    $("fed").value = c.due_date_kst || "";
    $("fes").value = c.due_time_kst || "";
    $("fee").textContent = "";
    kind = c.candidate_type;
    drawKind();
    $("fe").showModal();
  }
  $("fek").onclick = (e) => {
    kind = e.target.closest("button")?.dataset.k || kind;
    drawKind();
  };
  $("fef").onsubmit = (e) => {
    e.preventDefault();
    const [title, date, time] = [$("fet").value.trim(), $("fed").value, $("fes").value];
    if (!title) return void ($("fee").textContent = "제목을 적어 주세요");
    if (kind === "schedule_candidate" && !(date && time)) return void ($("fee").textContent = "약속은 날짜와 시간을 모두 정해 주세요");
    if (time && !date) return void ($("fee").textContent = "시간을 정하려면 날짜도 골라 주세요");
    Object.assign(picked, { title, due_date_kst: date || null, due_time_kst: time || null, candidate_type: kind });
    $("fe").close();
    put(picked);
  };

  Object.assign(hub, { findIn, left, loadFound });
}
