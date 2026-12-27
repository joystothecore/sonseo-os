// Changing a memo: what is being written, and saving it.
import { long } from "./memo-media.js";
import { parts, titleOf, whole } from "./memo-model.js";
import { LONG } from "./memo-write.js";

export function addDraft(hub) {
  const { $, connected, demo, onChange } = hub;

  hub.draft = null;
  const keep = () => (hub.draft.body = long($("nb").value, hub.draft.names));
  // What is being written, from the first change on.
  function begin() {
    if (hub.draft) return hub.draft;
    const m = hub.get(hub.open);
    const { title, head, body } = parts(m);
    return (hub.draft = { title, body, head, was: title, content: m.content.trim(), version: m.updated_at });
  }
  // Saves the draft. Resolves to false while something typed is still only on the screen.
  async function finish(quiet = false) {
    if (!hub.draft) return true;
    const mine = hub.draft;
    if (mine.busy) {
      const ok = await mine.busy;
      // That save took only what was written when it began, so what was typed since goes now.
      return ok && hub.draft === mine ? finish(quiet) : ok;
    }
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
        const copy = await hub.create({ title: fields.title ?? m.title ?? "", content, near: now || m });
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
    if (await finish()) hub.shut();
  }
  async function save() {
    $("cmsg").hidden = true;
    if (!(await finish())) return;
    hub.shut();
    // Unless something more important was said on the way.
    if ($("cmsg").hidden) hub.say("저장했어요");
  }
  // A phone can close the app without asking, so what is being written goes out first.
  document.addEventListener("visibilitychange", () => document.hidden && hub.draft && finish(true));

  Object.assign(hub, { begin, finish, keep, leave, save });
}
