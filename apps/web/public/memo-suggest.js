// Offered under what is being written: tags in use after a #, things to put in after a /.
import { tagAt, tagsLike } from "./memo-model.js";
import { slashAt, TOOLS, toolsLike } from "./memo-tools.js";
import { esc } from "./now-model.js";

export function addSuggest(hub) {
  const { root, $ } = hub;
  Object.assign(hub, { suggest });

  hub.hideTags = () => {};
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
      hub.hideTags = hide;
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
        return hub.use(t, TOOLS[tool]);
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
}
