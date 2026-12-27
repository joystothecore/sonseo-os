// The reward and the reason on the running screen, and the window where the reasons are written.
import { artLabel, artNames, artOf } from "./pixel-ui.js";
import {
  DEFAULT_REWARD,
  MAX_WISHES,
  cleanWishes,
  esc,
  hm,
  learnWant,
  pickWish,
} from "./now-model.js";
import { optBtn } from "./now-html.js";

export function addWords(hub) {
  const { $c, $o } = hub;
  Object.assign(hub, { drawRunCards, openWishes });

  let wishDraft = [];

  // ---- What waits at the end, and why it matters: both can be changed on the spot ----
  hub.editing = null; // { kind: "rw" | "ws", id, from, t, m, art }
  let cardsKey = "";
  // Pictures stay on this device, under the text they belong to.
  const pictures = hub.readLocal("sonseo.art.v1", {});
  hub.picture = (text, size) => artOf(text, pictures[text], size);

  function drawRunCards(x, step) {
    if (hub.editing && hub.editing.id !== x.id) hub.editing = null;
    const rw = hub.L.rewards[x.id] || DEFAULT_REWARD;
    const wish = pickWish(hub.L.wishes, x.t);
    const key = JSON.stringify([x.id, Boolean(step), rw.t, rw.m, wish, hub.editing, pictures[rw.t], pictures[wish]]);
    // Rebuilding while typing would break Korean composition.
    if (hub.editing?.typing || key === cardsKey) return;
    cardsKey = key;
    const card = (kind, label, text, art, reward) =>
      hub.editing?.kind === kind
        ? editForm(kind, label)
        : `<button type="button" class="ec" data-edit="${kind}" aria-label="${label}, ${esc(text)}, 고치기"><i>${hub.picture(art, 36)}</i><span><small>${label}</small><b class="${reward ? "rw" : ""}">${esc(text)}</b></span><em>고치기</em></button>`;
    $o("g2").innerHTML =
      card("rw", step ? "단계를 모두 끝내면" : "끝내면", `${rw.t} ${hm(rw.m)}`, rw.t, true) +
      (wish
        ? card("ws", "잊지 말아야 할 본질", wish, wish)
        : `<button type="button" class="tx" data-edit="new">잊지 말아야 할 본질 적기</button>`);
  }

  function editForm(kind, label) {
    const e = hub.editing;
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
    if (hub.editing) hub.editing.typing = false;
    hub.render();
  }
  $o("g2").onclick = (e) => {
    const b = e.target.closest("button");
    const x = hub.currentView?.task;
    if (!b || !x) return;
    const d = b.dataset;
    if (d.edit === "new") return openWishes();
    if (d.edit === "off") {
      hub.editing = null;
      return hub.render();
    }
    if (d.edit) {
      const rw = hub.L.rewards[x.id] || DEFAULT_REWARD;
      const t = d.edit === "rw" ? rw.t : pickWish(hub.L.wishes, x.t);
      hub.editing = { kind: d.edit, id: x.id, from: t, t, m: rw.m, art: pictures[t] || "" };
      redrawCards();
      $o("eft").focus();
      return;
    }
    if (!hub.editing) return;
    if (d.min) hub.editing.m = Number(d.min);
    else if (d.art !== undefined) hub.editing.art = d.art;
    else return;
    redrawCards();
  };
  $o("g2").oninput = (e) => {
    if (e.target.id !== "eft" || !hub.editing) return;
    hub.editing.t = e.target.value;
    hub.editing.typing = true;
  };
  $o("g2").onchange = async (e) => {
    const file = e.target.id === "efp" && e.target.files[0];
    const target = hub.editing;
    if (!file || !target) return;
    try {
      target.art = await dotPhoto(file);
    } catch {
      return hub.say("이 사진은 열 수 없어요");
    }
    if (hub.editing === target) redrawCards();
  };
  $o("g2").onsubmit = (e) => {
    e.preventDefault();
    const c = hub.editing;
    const t = c?.t.replace(/\s+/g, " ").trim();
    if (!t) return $o("eft")?.focus();
    hub.editing = null;
    if (c.art) pictures[t] = c.art;
    else delete pictures[t];
    hub.writeLocal("sonseo.art.v1", pictures);
    if (c.kind === "rw") {
      hub.L.rewards[c.id] = { t, m: c.m };
      hub.L.wants = learnWant(hub.L.wants, t);
      hub.queueStateChange(["rewards", "wants"]);
    } else if (t !== c.from) {
      hub.wishBase = hub.L.wishes.map((w) => w.t);
      hub.L.wishes = cleanWishes(hub.L.wishes.map((w) => (w.t === c.from ? { ...w, t } : w)));
      hub.queueStateChange(["wishes"]);
    }
    hub.render();
    $o("g2").querySelector(`[data-edit="${c.kind}"]`)?.focus();
  };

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
    wishDraft = (Array.isArray(hub.L.wishes) ? hub.L.wishes : []).map((w) => ({
      t: String(w.t || ""),
      w: Array.isArray(w.w) ? [...w.w] : [],
    }));
    hub.wishBase = wishDraft.map((w) => w.t);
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
    hub.L.wishes = cleanWishes(wishDraft);
    hub.queueStateChange(["wishes"]);
    $o("wis").close();
    hub.render();
  };
}
