// Saving the window of one task.
import { clampLength, patch, plannedDate } from "./tasks-model.js";
import { attempt, message, save } from "./tasks-save.js";

export function addFormSave(hub) {
  const { $, S } = hub;

  hub.last = null;

  $("form").onsubmit = (e) => {
    e.preventDefault();
    if (!hub.writable()) return;
    const old = hub.original,
      x = hub.ed;
    for (const [id, k] of Object.entries({
      title: "t",
      date: "d",
      time: "time",
      dead: "dl",
      memo: "m",
    })) {
      const value = $(id).value;
      if (
        old &&
        ["m", "t"].includes(k) &&
        value ===
          String(old[k] || "").replace(/\r\n?|\n/g, k === "m" ? "\n" : "")
      )
        x[k] = old[k];
      else x[k] = value;
    }
    if (!x.t.trim() || x.sub.some((s) => !s.t.trim())) return;
    const typed = $("ml")?.valueAsNumber;
    if (typed !== undefined) x.len = Number.isFinite(typed) ? clampLength(typed) : null;
    x.len ??= null;
    x.d = plannedDate(old, x.d, x.time);
    if (x.time && !x.d) x.d = patch(old, x).due_date || "";
    if (!old) {
      hub.last = attempt(hub.last, patch(null, x));
      x.key = hub.last.key;
      x.id = "local-" + x.key;
      x.createdAt = new Date().toISOString();
    }
    const index = old ? S.items.findIndex((z) => z.id === old.id) : -1;
    const list =
      index >= 0
        ? S.items
        : S.items.find((z) => z.sub.some((s) => s.id === old?.id))?.sub ||
          S.items;
    if (old && !list.some((z) => z.id === old.id)) {
      $("title").setCustomValidity(
        "목록이 바뀌었습니다. 내용을 복사한 뒤 다시 열어 주세요.",
      );
      $("title").reportValidity();
      return;
    }
    $("dlg").close();
    if (old) x.id = hub.resolve(x.id);
    // The edit is queued behind a running replan and sends only its own changes,
    // so the planned time must still be saved first.
    hub.onMutation(old ? [] : [x.id]);
    if (old) list[list.findIndex((z) => z.id === old.id)] = x;
    else list.unshift(x);
    hub.refresh();
    let newId = null;
    const added = () => {
      hub.aliases.set(x.id, newId);
      S.chk = S.chk.map((k) => (k === x.id ? newId : k));
      x.id = newId;
      if (hub.last?.key === x.key) hub.last = null;
    };
    hub.enqueue(async () => {
      try {
        await save(old, x, hub.send, (id) => (newId = id));
        if (!old) added();
        for (const s of x.sub)
          if (s.checked && !S.chk.includes(s.id)) S.chk.push(s.id);
        for (const s of x.sub) delete s.checked;
      } catch (error) {
        const i = list.indexOf(x);
        if (newId) {
          // The task itself was saved. Keep it with the subtasks that made it, and offer the rest again.
          added();
          const saved = { ...x, sub: x.sub.filter((s) => s.id) };
          if (i >= 0) list[i] = saved;
          hub.say("하위 할 일을 다 넣지 못했어요", () => hub.open(hub.find(saved.id) || saved, x), "다시 열기", true);
          return hub.refresh();
        }
        if (i >= 0) list.splice(i, 1, ...(old ? [old] : []));
        if (!old) S.chk = S.chk.filter((k) => k !== x.id);
        hub.say(
          message(error.code),
          () => hub.open(old ? hub.find(old.id) || old : null, x),
          "다시 열기",
          true,
        );
      }
      hub.refresh();
    });
  };
}
