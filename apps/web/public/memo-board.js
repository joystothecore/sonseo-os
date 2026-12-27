// The memo tab: writing, the board of sticky notes, one memo, and finding things to do in it.
import { addDraft } from "./memo-draft.js";
import { addFiles } from "./memo-files.js";
import { addFound } from "./memo-found.js";
import { MEMO_HTML } from "./memo-html.js";
import { addInsert } from "./memo-insert.js";
import { addPage } from "./memo-page.js";
import { addSearch } from "./memo-search.js";
import { addSuggest } from "./memo-suggest.js";
import { addSync } from "./memo-sync.js";
import { addTouch } from "./memo-touch.js";
import { addView } from "./memo-view.js";
import { addWrite } from "./memo-write.js";

export function mountMemos(host, { api, base = () => "", auth = () => ({}), connected, demo, nowFn = Date.now, onChange = () => {}, onRegistered = () => {} }) {
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = MEMO_HTML;
  const $ = (id) => root.getElementById(id);
  const page = $("one");

  // What the parts share: the app's tools, the screen, and each part's own state and functions.
  const hub = { root, $, page, api, base, auth, connected, demo, nowFn, onChange, onRegistered };
  addSync(hub);
  addView(hub);
  addTouch(hub);
  addSearch(hub);
  addWrite(hub);
  addSuggest(hub);
  addPage(hub);
  addDraft(hub);
  addInsert(hub);
  addFiles(hub);
  addFound(hub);

  root.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  $("mnote").lastChild.onclick = hub.load;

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
      const [ok] = await Promise.all([hub.load(), hub.loadFound()]);
      return ok;
    },
    compose() {
      if (hub.open && !hub.draft) hub.shut();
      if (hub.seeking && !hub.open) hub.seekOn(false);
      if (!hub.open) $("mt").focus();
    },
  };
}
