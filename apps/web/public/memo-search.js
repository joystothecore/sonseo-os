// Searching the memos.
import { seek } from "./memo-model.js";
import { esc } from "./now-model.js";

export function addSearch(hub) {
  const { $ } = hub;
  Object.assign(hub, { drawHits, seekOn });

  hub.seeking = false; // The search row and its results stand in for the board.

  function drawHits() {
    const q = $("sq").value;
    const hits = seek(hub.memos, q);
    $("sr").innerHTML = hits
      .map(({ m, t, line }) => `<button type="button" class="hr c${m.color ?? 0}" data-go="${esc(m.id)}"><b>${esc(t)}</b>${line ? `<small>${esc(line)}</small>` : ""}</button>`)
      .join("") || (q.trim() ? '<p class="hint">찾은 메모가 없어요</p>' : "");
  }
  function seekOn(on, text = "") {
    hub.seeking = on;
    $("sq").value = text;
    if (on) $("memo").classList.remove("full");
    hub.render();
    if (on && !text) $("sq").focus();
  }
  $("sb").onclick = () => seekOn(true);
  $("sx").onclick = () => seekOn(false);
  $("sq").oninput = drawHits;
  $("sq").onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) $("sq").blur();
    if (e.key === "Escape") seekOn(false);
  };
  $("sr").onclick = (e) => {
    const id = e.target.closest("[data-go]")?.dataset.go;
    if (id) hub.openMemo(id);
  };
}
