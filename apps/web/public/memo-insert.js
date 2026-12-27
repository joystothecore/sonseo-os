// The tools that put something into the text: marks and links to other memos.
import { seek, titleOf } from "./memo-model.js";
import { TOOLS } from "./memo-tools.js";
import { esc } from "./now-model.js";

export function addInsert(hub) {
  const { $ } = hub;
  Object.assign(hub, { use });

  // One tool, for the field it was chosen in.
  function use(t, { act, put }) {
    if (put) return mark(t, put);
    if (act === "memo") return pickLink(t);
    if (act === "find") return hub.findIn(t);
    const full = t.id === "nb" ? hub.draft.body : hub.written();
    // Below the line where the caret is, counted in the whole memo.
    const above = t.id === "nb" && hub.draft.head !== null ? hub.draft.head.split("\n").length : 0;
    const n = t.value.slice(0, t.selectionEnd).split("\n").length - 1;
    hub.below = { at: above + n, line: full.split("\n")[n] };
    if (act !== "url") {
      // The phone app learned to choose files in version 1.5.
      return hub.phone && !hub.phone.files ? hub.say("폰 앱을 새 버전으로 설치하면 넣을 수 있어요") : $(act === "pic" ? "mpi" : "mpf").click();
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
}
