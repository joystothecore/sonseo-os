// One memo: reading it, its color, its checkboxes, and throwing it away.
import { fill, frame, short, site } from "./memo-media.js";
import { face, kin, linked, markdown, parts, tick, titleOf } from "./memo-model.js";
import { toolRow, TOOLS } from "./memo-tools.js";
import { MAP } from "./memo-view.js";
import { esc } from "./now-model.js";

const PAPER = ["노랑", "보라", "분홍", "초록"];

export function addPage(hub) {
  const { root, $, page, connected, onChange } = hub;
  Object.assign(hub, { drawOne, openMemo, shut });

  hub.open = null; // The memo on screen, and the draft while it is being edited.

  function openMemo(id) {
    hub.open = id;
    hub.draft = null;
    page.textContent = "";
    hub.render();
  }
  function shut() {
    const m = hub.get(hub.open);
    hub.open = null;
    // Also stops a video.
    page.textContent = "";
    hub.draft = null;
    if (m && hub.view && (hub.view.z > 1.6 || hub.view.z < MAP)) {
      $("desk").hidden = false;
      $("memo").classList.remove("full");
      hub.center(m);
    }
    hub.render();
  }
  // A memo is written where it is read: the title is always a field, and a tap on the text turns
  // it into one, on the same paper.
  function drawOne() {
    hub.hideTags();
    const m = hub.get(hub.open);
    const f = face(m);
    const near = hub.memos.filter((o) => o !== m && (linked(m, hub.memos).includes(o) || linked(o, hub.memos).includes(m)));
    const same = kin(m, hub.memos);
    const byHand = (o) => m.links?.includes(o.id) || o.links?.includes(m.id);
    const chip = (o, cut) => `<span class="ch1"><button type="button" data-go="${esc(o.id)}">${esc(titleOf(o))}</button>${cut ? `<button type="button" data-cut="${esc(o.id)}" aria-label="${esc(titleOf(o))} 잇기 풀기">✕</button>` : ""}</span>`;
    const writing = !!hub.draft?.open;
    const up = hub.ups.filter((u) => u.memo === hub.open);
    const words = writing && short(hub.draft.body);
    $("memo").classList.remove("full");
    $("one").innerHTML = `<div class="nt"><button type="button" class="tx" data-do="back">${hub.seeking ? "〈 검색으로" : "〈 보드로"}</button><div id="nc" role="group" aria-label="메모 배경색">${PAPER.map((name, i) => `<button type="button" class="c${i}" data-paint="${i}" aria-label="${name}" aria-pressed="${i === (m.color ?? 0)}"><i></i></button>`).join("")}</div></div>
<textarea id="nh" rows="1" maxlength="100" autocomplete="off" enterkeyhint="next" aria-label="제목" placeholder="제목">${esc(hub.draft ? hub.draft.title : parts(m).title)}</textarea>
${writing
  ? `<textarea id="nb" class="paper c${m.color ?? 0}" aria-label="내용" placeholder="여기에 적어 주세요">\n${esc(words.shown)}</textarea><div class="tl" role="toolbar" aria-label="메모에 넣기">${toolRow()}</div>`
  : `<div class="paper read c${m.color ?? 0}" id="nr" tabindex="0" aria-label="내용, 누르면 고칠 수 있어요">${f.rest.trim() ? markdown(f.rest, f.from, hub.fileUrl) : up.length ? "" : '<p class="empty">여기를 눌러 적어 보세요</p>'}${up.map(hub.coming).join("")}</div>
<h3>이어진 메모 ${near.length}</h3><div class="near">${near.map((o) => chip(o, byHand(o))).join("") || '<span class="hint">보드에서 이 메모를 꾹 눌러 다른 메모 위에 놓거나, 글에 링크를 넣으면 이어져요.</span>'}</div>
${same.length ? `<h3>같은 태그 ${same.length}</h3><div class="near">${same.map((o) => chip(o)).join("")}</div>` : ""}`}
<div class="two2 bt"><button type="button" class="pb sub" data-do="del">버리기</button><button type="button" class="pb" data-do="save">저장하기</button></div>`;
    $("nh").oninput = () => {
      hub.begin().title = $("nh").value.replace(/\s*\n\s*/g, " ");
    };
    $("nh").onkeydown = (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      write();
    };
    if (!writing) return peek();
    hub.draft.names = words.names;
    hub.suggest($("nb"));
    $("nb").addEventListener("input", hub.keep);
    // The tools act on the caret, so a press on them must not take it away.
    page.querySelector(".tl").onmousedown = (e) => e.preventDefault();
  }
  // What videos and posts are called. It is asked once, and the memo is there without waiting for it.
  const known = new Map();
  function peek() {
    if (!connected()) return;
    for (const c of page.querySelectorAll("[data-pv]")) {
      const key = c.dataset.pv;
      if (!known.has(key)) {
        const at = key.indexOf(":");
        known.set(key, hub.call(`/api/memos/preview?kind=${key.slice(0, at)}&id=${encodeURIComponent(key.slice(at + 1))}`, "GET"));
      }
      known.get(key).then((r) => {
        if (!r.ok && r.status !== 404) known.delete(key);
        if (r.ok || key.startsWith("link:")) fill(c, r.ok ? r.data : {});
      });
    }
  }
  // `line` is the line of the text that was tapped; without one the caret goes to the end.
  function write(line = Infinity) {
    const top = $("nr")?.scrollTop || 0;
    if (!hub.draft?.open) {
      hub.begin().open = true;
      drawOne();
    }
    const t = $("nb");
    const at = t.value.split("\n").slice(0, line + 1).join("\n").length;
    t.focus({ preventScroll: true });
    t.setSelectionRange(at, at);
    if (line < Infinity) t.scrollTop = top;
  }
  function paint(color) {
    const m = hub.get(hub.open);
    const old = m.color ?? 0;
    if (color === old || !hub.online()) return;
    const wear = (c) => {
      m.color = c;
      if (hub.open !== m.id) return hub.render();
      const paper = page.querySelector(".paper");
      paper.className = paper.className.replace(/\bc\d\b/, "c" + c);
      for (const b of $("nc").children) b.setAttribute("aria-pressed", String(Number(b.dataset.paint) === c));
    };
    wear(color);
    hub.queue(() => hub.call("/api/memos/places", "POST", { paint: { id: m.id, color } })).then((r) => {
      if (r.ok) return;
      if (m.color === color) wear(old);
      hub.say("색을 저장하지 못해서 원래대로 돌렸어요");
    });
  }
  function toggle(line) {
    const m = hub.get(hub.open);
    if (!hub.online()) return;
    const old = m.content;
    const next = tick(old, line);
    if (next === old) return;
    m.content = next;
    hub.patch(m, () => ({ content: m.content }), () => (m.content = old));
    drawOne();
  }
  async function toss() {
    const m = hub.get(hub.open);
    if (!hub.online()) return;
    hub.draft = null;
    hub.memos = hub.memos.filter((o) => o !== m);
    hub.open = null;
    onChange(hub.memos);
    hub.render();
    const bring = () => {
      if (!hub.get(m.id)) hub.memos.unshift(m);
      onChange(hub.memos);
      hub.render();
    };
    hub.say("메모를 버렸어요", async () => {
      bring();
      const back = await hub.queue(() => hub.call(`/api/memos/${m.id}/restore`, "POST"));
      if (!back.ok) hub.say("되돌리지 못했어요. 연결을 확인해 주세요"), hub.load();
    });
    const r = await hub.queue(() => hub.call("/api/memos/" + m.id, "DELETE"));
    if (!r.ok && r.code !== "MEMO_NOT_FOUND") bring(), hub.say("버리지 못해서 다시 붙여 뒀어요");
  }
  page.addEventListener("click", async (e) => {
    if (e.target.closest("a[href]")) return;
    const b = e.target.closest("button, [data-link], [data-tag], [data-line]");
    if (!b) {
      // A tap on the text, but not the end of selecting some of it.
      const paper = e.target.closest("#nr");
      if (!paper || String(root.getSelection?.() ?? "")) return;
      const row = [...paper.children].findIndex((x) => x.contains(e.target));
      return write(row < 0 || e.target.closest(".empty") ? Infinity : row);
    }
    const { do: act, tool, go, cut, link, tag, line, paint: color, play, file } = b.dataset;
    if (act === "back") return hub.leave();
    if (act === "save") return hub.save();
    if (act === "del") return toss();
    if (play) return void ((b.closest(".mvid") || b.closest(".mhere")).outerHTML = frame(site(play)));
    if (tool) return hub.use($("nb"), TOOLS[tool]);
    if (color !== undefined) return paint(Number(color));
    // The rest leaves the text or changes the same memo, so what was written is saved first.
    if (hub.draft && !(await hub.finish())) return;
    if (file) return hub.viewFile(file);
    if (go) return openMemo(go);
    if (cut) {
      const back = hub.unlink(hub.get(hub.open), hub.get(cut));
      return hub.say("이은 것을 풀었어요", back);
    }
    if (line !== undefined) return toggle(Number(line));
    if (tag) {
      shut();
      return hub.seekOn(true, "#" + tag);
    }
    const m = hub.memos.find((o) => titleOf(o) === link && o.id !== hub.open);
    m ? openMemo(m.id) : hub.say("그 제목의 메모가 없어요");
  });
  page.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.id === "nr") {
      e.preventDefault();
      return write();
    }
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-link], [data-tag], [data-line]")) {
      e.preventDefault();
      e.target.click();
    }
  });
  // Two fingers coming together go back to the board.
  let wide = 0;
  page.addEventListener("touchmove", (e) => {
    if (e.touches.length < 2) return;
    e.preventDefault();
    const [a, b] = e.touches;
    const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    wide ||= d;
    if (d > wide * 0.72) return;
    wide = Infinity;
    hub.leave();
  }, { passive: false });
  for (const t of ["touchend", "touchcancel"]) page.addEventListener(t, (e) => !e.touches.length && (wide = 0));
}
