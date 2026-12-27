// The memo tab: writing, the board of sticky notes, one memo, and finding things to do in it.
import { addDraft } from "./memo-draft.js";
import { MEMO_HTML } from "./memo-html.js";
import { bare, insert, send, short, split, token, without } from "./memo-media.js";
import { face, isPlan, seek, titleOf, unsettled, when } from "./memo-model.js";
import { addPage } from "./memo-page.js";
import { addSearch } from "./memo-search.js";
import { addSuggest } from "./memo-suggest.js";
import { addSync } from "./memo-sync.js";
import { TOOLS } from "./memo-tools.js";
import { addTouch } from "./memo-touch.js";
import { addView } from "./memo-view.js";
import { addWrite, LONG } from "./memo-write.js";
import { esc } from "./now-model.js";

export function mountMemos(host, { api, base = () => "", auth = () => ({}), connected, demo, nowFn = Date.now, onChange = () => {}, onRegistered = () => {} }) {
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = MEMO_HTML;
  const $ = (id) => root.getElementById(id);
  const page = $("one");

  // What the parts share: the app's tools, the screen, and each part's own state and functions.
  const hub = { root, $, page, api, base, connected, demo, nowFn, onChange };
  addSync(hub);
  addView(hub);
  addTouch(hub);
  addSearch(hub);
  addWrite(hub);
  addSuggest(hub);
  addPage(hub);
  addDraft(hub);

  let found = [];
  // One tool, for the field it was chosen in.
  function use(t, { act, put }) {
    if (put) return mark(t, put);
    if (act === "memo") return pickLink(t);
    if (act === "find") return findIn(t);
    const full = t.id === "nb" ? hub.draft.body : hub.written();
    // Below the line where the caret is, counted in the whole memo.
    const above = t.id === "nb" && hub.draft.head !== null ? hub.draft.head.split("\n").length : 0;
    const n = t.value.slice(0, t.selectionEnd).split("\n").length - 1;
    below = { at: above + n, line: full.split("\n")[n] };
    if (act !== "url") {
      // The phone app learned to choose files in version 1.5.
      return phone && !phone.files ? hub.say("폰 앱을 새 버전으로 설치하면 넣을 수 있어요") : $(act === "pic" ? "mpi" : "mpf").click();
    }
    $("mpe").textContent = "";
    $("mpa").value = "";
    $("mp").showModal();
  }
  $("tl").onmousedown = (e) => e.preventDefault();
  $("tl").onclick = (e) => {
    const tool = e.target.closest("[data-tool]")?.dataset.tool;
    if (tool) use($("mb"), TOOLS[tool]);
  };
  function mark(t, tool) {
    const { value: v, selectionStart: a, selectionEnd: b } = t;
    if (tool === "**") t.setRangeText(`**${v.slice(a, b) || "굵게"}**`, a, b, "end");
    else if (tool === "#") t.setRangeText(/\S$/.test(v.slice(0, a)) ? " #" : "#", a, b, "end");
    else {
      const s = v.lastIndexOf("\n", a - 1) + 1;
      t.setRangeText(tool, s, s, "end");
      t.setSelectionRange(b + tool.length, b + tool.length);
    }
    t.focus();
    t.dispatchEvent(new Event("input"));
  }
  // Choosing a memo to point to, so nobody has to type a title exactly.
  function drawLinks() {
    const q = $("lq").value;
    const others = hub.memos.filter((o) => o.id !== hub.open);
    const list = q.trim() ? seek(others, q).map((h) => h.m) : [...others].sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
    $("ll").innerHTML = list.slice(0, 50).map((o) => `<button type="button" class="hr c${o.color ?? 0}" data-to="${esc(o.id)}"><b>${esc(titleOf(o))}</b></button>`).join("") || '<p class="hint">찾은 메모가 없어요</p>';
  }
  let into = null; // The field, and where in it: closing the window can move the caret.
  function pickLink(t) {
    into = { t, from: t.selectionStart, to: t.selectionEnd };
    $("lq").value = "";
    drawLinks();
    $("lk").showModal();
  }
  $("lq").oninput = drawLinks;
  $("ll").onclick = (e) => {
    const o = hub.get(e.target.closest("[data-to]")?.dataset.to);
    $("lk").close();
    const { t, from, to } = into;
    if (!o || !t.isConnected) return;
    t.setRangeText(`[[${titleOf(o)}]]`, from, to, "end");
    t.focus();
    t.dispatchEvent(new Event("input"));
  };
  // On their way to Drive: { key, memo, name, done }. Without a memo it is for the new one being written.
  const ups = [];
  const coming = (u) => `<div class="mup"><b>${esc(u.name)}</b><small>구글 드라이브에 올리는 중</small><span><i style="width:${u.done}%" data-up="${u.key}"></i></span></div>`;
  const drawComing = () => ($("cu").innerHTML = ups.filter((u) => !u.memo).map(coming).join(""));
  let below = null;
  const phone = window.SonseoPhone;
  for (const id of ["mpi", "mpf"]) {
    $(id).onchange = () => {
      const list = [...$(id).files];
      $(id).value = "";
      upload(list);
    };
  }
  // Adds one line to the new memo being written.
  function add(line) {
    const t = $("mb");
    const [old, caret] = [t.value, t.selectionStart];
    const next = insert(hub.written(), line, below);
    below = next.spot;
    const words = short(next.text);
    hub.held = words.names;
    t.value = words.shown;
    // The caret stays with the words it was at.
    const end = words.shown.split("\n").slice(0, next.spot.at + 1).join("\n").length;
    const to = old.slice(0, caret) === t.value.slice(0, caret) && caret < end - 1 && old.split("\n")[next.spot.at] ? caret : end;
    t.setSelectionRange(to, to);
  }
  $("mpu").onsubmit = async (e) => {
    e.preventDefault();
    const address = $("mpa").value.trim();
    if (!/^https?:\/\/[^\s<>"']+\.[^\s<>"']+$/.test(address)) return void ($("mpe").textContent = "https://로 시작하는 주소를 붙여 주세요");
    $("mp").close();
    const id = hub.open;
    if (!id) return add(address);
    if (!(await hub.finish())) return;
    hub.render();
    if (hub.get(id)) place(hub.get(id), address);
  };
  // Adds one line to a memo, whatever the memo is doing by then.
  function place(m, line) {
    if (hub.open === m.id && hub.draft?.open) {
      const t = $("nb");
      const [a, b] = [t.selectionStart, t.selectionEnd];
      hub.draft.body = hub.draft.body ? `${hub.draft.body}\n${line}` : line;
      const words = short(hub.draft.body);
      hub.draft.names = words.names;
      t.value = words.shown;
      t.setSelectionRange(a, b);
      return Promise.resolve({ ok: true });
    }
    // Only the title is being written: it is saved together with this.
    if (hub.open === m.id && hub.draft) {
      hub.draft.body = hub.draft.body ? `${hub.draft.body}\n${line}` : line;
      return hub.finish().then((ok) => (hub.render(), { ok }));
    }
    if (!hub.online()) return Promise.resolve({ ok: false });
    const old = m.content;
    const next = insert(old, line, below);
    below = next.spot;
    m.content = next.text;
    const sent = hub.patch(m, () => ({ content: m.content }), () => {
      if (m.content === next.text) m.content = old;
    });
    hub.render();
    if (hub.open === m.id) page.querySelectorAll("#nr > *")[Math.max(0, next.spot.at - face(m).from)]?.scrollIntoView({ block: "nearest" });
    return sent;
  }
  const WHY = {
    DRIVE_NOT_CONNECTED: "구글 드라이브가 아직 연결되지 않았어요",
    DRIVE_NOT_ALLOWED: "구글 드라이브 권한을 다시 허락해야 해요",
    DRIVE_FULL: "구글 드라이브에 남은 자리가 없어요",
    FILE_TOO_LARGE: "90MB보다 큰 파일은 올릴 수 없어요",
  };
  async function upload(list) {
    const id = hub.open;
    if (!list.length || (id && !(await hub.finish()))) return;
    if (!connected()) return void (demo() ? hub.say("연결되면 넣을 수 있어요") : hub.online());
    const redraw = () => (id ? hub.render() : drawComing());
    const mine = list.map((file) => ({ key: String(Math.random()).slice(2), memo: id, name: file.name, done: 0, file }));
    ups.push(...mine);
    redraw();
    if (id) page.querySelector(".mup")?.scrollIntoView({ block: "nearest" });
    let all = true;
    // One after another, so they stay in the order they were chosen.
    for (const u of mine) {
      const { file } = u;
      const r = file.size > 90 * 1024 * 1024
        ? { code: "FILE_TOO_LARGE" }
        : await send(`${base()}/api/memos/files?${new URLSearchParams({ name: file.name, type: file.type, size: file.size })}`, file, auth(), (part) => {
            u.done = Math.round(part * 100);
            const bar = root.querySelector(`[data-up="${u.key}"]`);
            if (bar) bar.style.width = u.done + "%";
          });
      ups.splice(ups.indexOf(u), 1);
      const m = hub.get(id);
      if (r.ok && !id) {
        add(token(file, r.id));
        redraw();
      } else if (r.ok && m) {
        const saved = await place(m, token(file, r.id));
        if (saved.ok) hub.say("구글 드라이브에 올렸어요");
      } else {
        all = false;
        redraw();
        if (!r.ok) hub.say(WHY[r.code] || `${file.name}, 올리지 못했어요. 연결을 확인하고 다시 넣어 주세요`);
      }
      // The same reason would stop the rest.
      if (WHY[r.code] && r.code !== "FILE_TOO_LARGE") {
        for (const x of mine) if (ups.includes(x)) ups.splice(ups.indexOf(x), 1);
        redraw();
        break;
      }
    }
    if (id || !hub.after || (all && ups.some((u) => !u.memo))) return;
    hub.after = false;
    $("save").textContent = "저장하기";
    // Something that did not arrive is for the owner to decide about first.
    if (all) $("save").click();
  }
  let seen = null;
  function viewFile(id) {
    const m = hub.get(hub.open);
    seen = m.content.split("\n").flatMap((l) => split(l).items).find((i) => i.id === id);
    if (!seen) return;
    $("mvh").textContent = seen.name;
    $("mv").classList.toggle("wide", seen.kind === "pic");
    // The small picture is there at once; the whole one takes its place.
    $("mvi").innerHTML = seen.kind === "pic" ? `<img src="${esc(hub.fileUrl(seen))}" style="background-image:url('${esc(hub.fileUrl(seen, "small"))}')" alt="${esc(seen.name)}">` : "";
    const large = $("mvi").firstChild;
    // A kind of picture the browser cannot draw.
    if (large) large.onerror = () => ((large.onerror = null), (large.src = hub.fileUrl(seen, "small")));
    $("mvs").href = hub.fileUrl(seen, "save");
    $("mvs").download = seen.name;
    $("mvd").href = `https://drive.google.com/file/d/${seen.id}/view`;
    $("mv").showModal();
  }
  $("mv").onclose = () => ($("mvi").textContent = "");
  $("mvx").onclick = () => {
    $("mv").close();
    const m = hub.get(hub.open);
    if (!m || !hub.online()) return;
    const old = m.content;
    const next = without(old, seen.id);
    if (!next.trim() && !m.title) return hub.say("이 메모에는 이것만 있어요. 지우려면 버리기를 눌러 주세요");
    const put = (text, before) => {
      m.content = text;
      hub.patch(m, () => ({ content: m.content }), () => m.content === text && (m.content = before));
      hub.render();
    };
    put(next, old);
    hub.say("메모에서 뺐어요", () => hub.get(m.id) && m.content === next && put(old, next));
  };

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
  root.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  $("mnote").lastChild.onclick = hub.load;

  Object.assign(hub, { coming, left, ups, use, viewFile });

  hub.render();
  return {
    load: hub.load,
    // Only for the made-up data before the first connection.
    add(memo) {
      hub.memos.unshift(memo);
      hub.settle();
      onChange(hub.memos);
      hub.render();
    },
    async show() {
      hub.render();
      const [ok] = await Promise.all([hub.load(), loadFound()]);
      return ok;
    },
    compose() {
      if (hub.open && !hub.draft) hub.shut();
      if (hub.seeking && !hub.open) hub.seekOn(false);
      if (!hub.open) $("mt").focus();
    },
  };
}
