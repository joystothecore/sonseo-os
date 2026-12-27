// The memo tab: writing, the board of sticky notes, one memo, and finding things to do in it.
import { MEMO_HTML } from "./memo-html.js";
import {
  bare, fill, frame, insert, long, send, short, site, split, token, without
} from "./memo-media.js";
import {
  COLORS, face, freeSpot, isPlan, kin, linked, markdown, parts, seek, SIZE, tagAt, tagsLike, tick,
  titleOf, unsettled, when, whole
} from "./memo-model.js";
import { addSync } from "./memo-sync.js";
import { slashAt, toolRow, TOOLS, toolsLike } from "./memo-tools.js";
import { addTouch } from "./memo-touch.js";
import { addView, MAP } from "./memo-view.js";
import { esc } from "./now-model.js";

const PAPER = ["노랑", "보라", "분홍", "초록"];

export function mountMemos(host, { api, base = () => "", auth = () => ({}), connected, demo, nowFn = Date.now, onChange = () => {}, onRegistered = () => {} }) {
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = MEMO_HTML;
  const $ = (id) => root.getElementById(id);
  const page = $("one");

  // What the parts share: the app's tools, the screen, and each part's own state and functions.
  const hub = { root, $, page, api, base, connected, demo, onChange };
  addSync(hub);
  addView(hub);
  addTouch(hub);

  hub.open = null; // The memo on screen, and the draft while it is being edited.
  hub.draft = null;
  let found = [];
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
    if (id) openMemo(id);
  };

  let sending = false;
  let attempt = null;
  async function create({ title, content, near }) {
    const [w, h] = hub.middle();
    const v = !near && hub.view && hub.view.z >= MAP ? hub.view : { x: 0, y: 0, z: 1 };
    const spot = near
      ? freeSpot(hub.memos, near.board_x + SIZE, near.board_y)
      : freeSpot(hub.memos, ((w || 200) - v.x) / v.z - SIZE / 2, ((h || 200) - v.y) / v.z - SIZE / 2);
    const same = JSON.stringify([title, content]);
    // The same draft keeps its key and place, so pressing again cannot stick it on twice.
    if (attempt?.same !== same) attempt = { same, key: crypto.randomUUID(), body: { title, content, ...spot, color: hub.memos.length % COLORS } };
    const { key, body } = attempt;
    let memo;
    if (connected()) {
      const r = await hub.queue(() => hub.call("/api/memos", "POST", body, { "Idempotency-Key": key }));
      if (!r.ok) return { code: r.status === 413 ? "LONG" : "FAILED" };
      memo = r.data.memo;
    } else {
      const at = new Date(nowFn()).toISOString();
      memo = { id: "memo_demo_" + key, title, content, board_x: body.x, board_y: body.y, color: body.color, links: [], created_at: at, updated_at: at };
    }
    attempt = null;
    if (!hub.get(memo.id)) hub.memos.unshift(memo);
    onChange(hub.memos);
    return { memo };
  }
  const LONG = "글이 너무 길어요. 나눠서 저장해 주세요";
  let held = new Map(); // The files in the field, by the names shown for them.
  let after = false; // Saving waits for the files still on their way.
  const written = () => long($("mb").value, held);
  $("save").onclick = async () => {
    const [title, content] = [$("mt").value.trim(), written().trim()];
    const coming = ups.some((u) => !u.memo);
    if (!title && !content && !coming) return $("mt").focus();
    if (sending || !hub.online()) return;
    if (coming) {
      after = true;
      return void ($("save").textContent = "다 올라가면 저장해요");
    }
    sending = true;
    $("save").textContent = "붙이고 있어요";
    const { memo, code } = await create({ title, content });
    sending = false;
    $("save").textContent = "저장하기";
    if (!memo) return hub.say(code === "LONG" ? LONG : "저장하지 못했어요. 적은 글은 그대로 있어요");
    // What was typed while it was being saved stays.
    if ($("mt").value.trim() === title && written().trim() === content) {
      $("mt").value = $("mb").value = "";
      held = new Map();
    }
    root.activeElement?.blur();
    hub.center(memo);
    hub.render();
    hub.say("보드에 붙였어요");
  };

  let hideTags = () => {};
  // Where the character at `i` sits on the screen, read from a copy of the field.
  function spot(t, i) {
    const css = getComputedStyle(t);
    const copy = document.createElement("div");
    for (const k of ["font", "letterSpacing", "lineHeight", "padding", "border", "boxSizing", "wordBreak"]) copy.style[k] = css[k];
    copy.style.cssText += `;position:fixed;left:-9999px;top:0;width:${t.clientWidth}px;white-space:pre-wrap;overflow-wrap:break-word`;
    copy.textContent = t.value.slice(0, i);
    const mark = document.createElement("span");
    mark.textContent = t.value.slice(i, i + 1) || ".";
    copy.append(mark);
    root.append(copy);
    const box = t.getBoundingClientRect();
    const at = { x: box.left + mark.offsetLeft, top: box.top + mark.offsetTop - t.scrollTop, h: parseFloat(css.lineHeight) || mark.offsetHeight };
    copy.remove();
    return at;
  }
  function suggest(t) {
    const list = $("tgs");
    let word = null; // Where the # or / is.
    let on = -1;
    const hide = () => {
      word = null;
      list.hidden = true;
    };
    const show = () => {
      const still = t.selectionStart === t.selectionEnd;
      const tag = still && tagAt(t.value, t.selectionStart);
      const slash = still && slashAt(t.value, t.selectionStart);
      word = tag || slash;
      const rows = tag
        ? tagsLike(hub.memos, tag.word).slice(0, 30).map((n) => `<button type="button" role="option" tabindex="-1" data-tag="${esc(n)}">#${esc(n)}</button>`)
        : slash
          ? toolsLike(slash.word).map((o) => `<button type="button" role="option" tabindex="-1" data-tool="${TOOLS.indexOf(o)}">${o.icon || "<i></i>"}<span>${o.name}<small>${o.hint}</small></span></button>`)
          : [];
      if (!rows.length) return hide();
      hideTags = hide;
      on = -1;
      list.innerHTML = rows.join("");
      list.setAttribute("aria-label", tag ? "쓰던 태그" : "메모에 넣기");
      list.onclick = (e) => pick(e.target.closest("button"));
      list.hidden = false;
      list.scrollTop = 0;
      const at = spot(t, word.start);
      const low = window.visualViewport?.height ?? innerHeight;
      const under = low - (at.top + at.h) - 14;
      const h = Math.min(list.scrollHeight, tag ? 220 : 300);
      // Below the line, or above it when the keyboard leaves no room there.
      const above = under < Math.min(h, tag ? 92 : 150) && at.top - 14 > under;
      const room = Math.min(h, above ? at.top - 14 : under);
      list.style.maxHeight = room + "px";
      list.style.top = (above ? at.top - room - 6 : at.top + at.h + 6) + "px";
      list.style.left = Math.max(10, Math.min(at.x, innerWidth - list.offsetWidth - 10)) + "px";
    };
    const pick = (row) => {
      if (!row || !word) return;
      const { start } = word;
      const { tag: name, tool } = row.dataset;
      // Leaving the field first ends a syllable the keyboard is still putting together.
      t.blur();
      const end = start + 1 + t.value.slice(start + 1).match(tool ? /^\p{L}*/u : /^[\p{L}\p{N}_-]*/u)[0].length;
      if (tool) {
        t.setRangeText("", start, end, "end");
        t.dispatchEvent(new Event("input"));
        hide();
        return use(t, TOOLS[tool]);
      }
      t.setRangeText(`#${name}${/^\s/.test(t.value.slice(end)) ? "" : " "}`, start, end, "end");
      t.focus();
      t.dispatchEvent(new Event("input"));
      hide();
    };
    t.addEventListener("input", show);
    t.addEventListener("click", show);
    t.addEventListener("blur", hide);
    t.addEventListener("scroll", hide);
    t.addEventListener("keydown", (e) => {
      if (!word || e.isComposing) return;
      const rows = [...list.children];
      if (e.key === "Escape") hide();
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        on = (on + (e.key === "ArrowDown" ? 1 : on < 0 ? 0 : -1) + rows.length) % rows.length;
        rows.forEach((r, i) => r.setAttribute("aria-selected", String(i === on)));
        rows[on].scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" && on >= 0) pick(rows[on]);
      else return;
      e.preventDefault();
    });
  }
  // A press on the list must not take the caret out of the text.
  $("tgs").addEventListener("mousedown", (e) => e.preventDefault());
  suggest($("mb"));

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
    hideTags();
    const m = hub.get(hub.open);
    const f = face(m);
    const near = hub.memos.filter((o) => o !== m && (linked(m, hub.memos).includes(o) || linked(o, hub.memos).includes(m)));
    const same = kin(m, hub.memos);
    const byHand = (o) => m.links?.includes(o.id) || o.links?.includes(m.id);
    const chip = (o, cut) => `<span class="ch1"><button type="button" data-go="${esc(o.id)}">${esc(titleOf(o))}</button>${cut ? `<button type="button" data-cut="${esc(o.id)}" aria-label="${esc(titleOf(o))} 잇기 풀기">✕</button>` : ""}</span>`;
    const writing = !!hub.draft?.open;
    const up = ups.filter((u) => u.memo === hub.open);
    const words = writing && short(hub.draft.body);
    $("memo").classList.remove("full");
    $("one").innerHTML = `<div class="nt"><button type="button" class="tx" data-do="back">${hub.seeking ? "〈 검색으로" : "〈 보드로"}</button><div id="nc" role="group" aria-label="메모 배경색">${PAPER.map((name, i) => `<button type="button" class="c${i}" data-paint="${i}" aria-label="${name}" aria-pressed="${i === (m.color ?? 0)}"><i></i></button>`).join("")}</div></div>
<textarea id="nh" rows="1" maxlength="100" autocomplete="off" enterkeyhint="next" aria-label="제목" placeholder="제목">${esc(hub.draft ? hub.draft.title : parts(m).title)}</textarea>
${writing
  ? `<textarea id="nb" class="paper c${m.color ?? 0}" aria-label="내용" placeholder="여기에 적어 주세요">\n${esc(words.shown)}</textarea><div class="tl" role="toolbar" aria-label="메모에 넣기">${toolRow()}</div>`
  : `<div class="paper read c${m.color ?? 0}" id="nr" tabindex="0" aria-label="내용, 누르면 고칠 수 있어요">${f.rest.trim() ? markdown(f.rest, f.from, hub.fileUrl) : up.length ? "" : '<p class="empty">여기를 눌러 적어 보세요</p>'}${up.map(coming).join("")}</div>
<h3>이어진 메모 ${near.length}</h3><div class="near">${near.map((o) => chip(o, byHand(o))).join("") || '<span class="hint">보드에서 이 메모를 꾹 눌러 다른 메모 위에 놓거나, 글에 링크를 넣으면 이어져요.</span>'}</div>
${same.length ? `<h3>같은 태그 ${same.length}</h3><div class="near">${same.map((o) => chip(o)).join("")}</div>` : ""}`}
<div class="two2 bt"><button type="button" class="pb sub" data-do="del">버리기</button><button type="button" class="pb" data-do="save">저장하기</button></div>`;
    $("nh").oninput = () => {
      begin().title = $("nh").value.replace(/\s*\n\s*/g, " ");
    };
    $("nh").onkeydown = (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      write();
    };
    if (!writing) return peek();
    hub.draft.names = words.names;
    suggest($("nb"));
    $("nb").addEventListener("input", keep);
    // The tools act on the caret, so a press on them must not take it away.
    page.querySelector(".tl").onmousedown = (e) => e.preventDefault();
  }
  const keep = () => (hub.draft.body = long($("nb").value, hub.draft.names));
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
  // What is being written, from the first change on.
  function begin() {
    if (hub.draft) return hub.draft;
    const m = hub.get(hub.open);
    const { title, head, body } = parts(m);
    return (hub.draft = { title, body, head, was: title, content: m.content.trim(), version: m.updated_at });
  }
  // `line` is the line of the text that was tapped; without one the caret goes to the end.
  function write(line = Infinity) {
    const top = $("nr")?.scrollTop || 0;
    if (!hub.draft?.open) {
      begin().open = true;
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
  // Saves the draft. Resolves to false while something typed is still only on the screen.
  async function finish(quiet = false) {
    if (!hub.draft) return true;
    if (hub.draft.busy) return hub.draft.busy;
    const mine = hub.draft;
    const m = hub.get(hub.open);
    const title = mine.title.trim();
    const { body } = mine;
    const next = whole(mine, title, body);
    const { content } = next;
    const fields = {
      ...(content !== mine.content && { content }),
      ...(next.title !== undefined && (next.title || m.title) && { title: next.title }),
    };
    if (!Object.keys(fields).length) {
      if (!quiet) hub.draft = null;
      return true;
    }
    if (!content && !(fields.title ?? m.title)) return hub.say("제목이나 내용을 적어 주세요. 지우려면 버리기를 눌러 주세요"), false;
    if (!connected() && !demo()) return quiet || hub.online(), false;
    const called = titleOf(m);
    // Others point here by title only when no other memo has the same one.
    const alone = hub.memos.filter((o) => titleOf(o) === called).length === 1;
    // A memo without a title of its own is called by its first line, which may have changed.
    const name = titleOf({ title: m.title, content: m.content, ...fields });
    const relink = name !== called && alone && hub.memos.some((o) => o !== m && o.content.includes(`[[${called}]]`));
    mine.busy = (async () => {
      let r = { ok: true };
      if (connected()) {
        r = await hub.queue(() => hub.call("/api/memos/" + m.id, "PATCH", { ...fields, ...(relink && { relink_from: called, ...(!fields.title && { relink_to: name }) }), expected_updated_at: mine.version }));
      }
      if (r.code === "VERSION_CONFLICT" || r.code === "MEMO_NOT_FOUND") {
        await hub.load();
        const now = hub.get(m.id);
        // The answer to an earlier try may have been lost: then it is already there.
        if (now && now.content === content && titleOf(now) === name) return true;
        const copy = await create({ title: fields.title ?? m.title ?? "", content, near: now || m });
        if (!copy.memo) return hub.say("다른 곳에서 먼저 바뀌었고, 지금 적은 글은 아직 저장하지 못했어요"), false;
        hub.say("다른 곳에서 먼저 바뀌어서, 지금 적은 글은 새 메모로 붙였어요");
        if (hub.open === m.id) hub.open = copy.memo.id;
        return true;
      }
      if (!r.ok) {
        if (!quiet) hub.say(r.status === 413 ? LONG : "저장하지 못했어요. 적은 글은 그대로 있어요");
        return false;
      }
      if (r.data) Object.assign(m, r.data.memo, { board_x: m.board_x, board_y: m.board_y });
      else Object.assign(m, fields);
      if (relink) {
        if (!connected()) for (const o of hub.memos) o.content = o.content.replaceAll(`[[${called}]]`, () => `[[${titleOf(m)}]]`);
        else hub.load();
      }
      onChange(hub.memos);
      return true;
    })();
    const ok = await mine.busy;
    mine.busy = null;
    if (!ok || hub.draft !== mine) return ok;
    // What is typed from here on is compared with what was just saved.
    const now = hub.get(hub.open);
    Object.assign(mine, { was: title, content: now.content, version: now.updated_at, ...(next.head !== undefined && { head: next.head }) });
    if (mine.title.trim() !== title || mine.body !== body) return false;
    if (!quiet) hub.draft = null;
    return true;
  }
  async function leave() {
    if (await finish()) shut();
  }
  async function save() {
    $("cmsg").hidden = true;
    if (!(await finish())) return;
    shut();
    // Unless something more important was said on the way.
    if ($("cmsg").hidden) hub.say("저장했어요");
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
    if (act === "back") return leave();
    if (act === "save") return save();
    if (act === "del") return toss();
    if (play) return void ((b.closest(".mvid") || b.closest(".mhere")).outerHTML = frame(site(play)));
    if (tool) return use($("nb"), TOOLS[tool]);
    if (color !== undefined) return paint(Number(color));
    // The rest leaves the text or changes the same memo, so what was written is saved first.
    if (hub.draft && !(await finish())) return;
    if (file) return viewFile(file);
    if (go) return openMemo(go);
    if (cut) {
      const back = hub.unlink(hub.get(hub.open), hub.get(cut));
      return hub.say("이은 것을 풀었어요", back);
    }
    if (line !== undefined) return toggle(Number(line));
    if (tag) {
      shut();
      return seekOn(true, "#" + tag);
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
  // One tool, for the field it was chosen in.
  function use(t, { act, put }) {
    if (put) return mark(t, put);
    if (act === "memo") return pickLink(t);
    if (act === "find") return findIn(t);
    const full = t.id === "nb" ? hub.draft.body : written();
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
    const next = insert(written(), line, below);
    below = next.spot;
    const words = short(next.text);
    held = words.names;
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
    if (!(await finish())) return;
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
      return finish().then((ok) => (hub.render(), { ok }));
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
    if (!list.length || (id && !(await finish()))) return;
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
    if (id || !after || (all && ups.some((u) => !u.memo))) return;
    after = false;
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
    leave();
  }, { passive: false });
  for (const t of ["touchend", "touchcancel"]) page.addEventListener(t, (e) => !e.touches.length && (wide = 0));
  // A phone can close the app without asking, so what is being written goes out first.
  document.addEventListener("visibilitychange", () => document.hidden && hub.draft && finish(true));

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
    if (t.id === "mb") return search(bare(written()).trim() || $("mt").value.trim(), null);
    if (!(await finish())) return;
    drawOne();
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

  Object.assign(hub, { drawHits, drawOne, left, openMemo, shut });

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
      if (hub.open && !hub.draft) shut();
      if (hub.seeking && !hub.open) seekOn(false);
      if (!hub.open) $("mt").focus();
    },
  };
}
