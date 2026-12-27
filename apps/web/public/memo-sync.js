// Reading the memos, sending changes one after another, and the short messages.
import { firstPlaces } from "./memo-model.js";

export function addSync(hub) {
  const { $, api, base, connected, demo, onChange } = hub;

  hub.memos = [];
  hub.loaded = false;
  let seq = 0;
  let writing = 0;
  let tail = Promise.resolve();

  const get = (id) => hub.memos.find((m) => m.id === id);
  const fileUrl = (f, how) => `${base()}/api/memos/files/${f.id}?name=${encodeURIComponent(f.name)}${how ? `&${how}=1` : ""}`;

  let msgTimer;
  function say(text, action) {
    clearTimeout(msgTimer);
    const [span, button] = $("cmsg").children;
    span.textContent = text;
    button.textContent = action ? "되돌리기" : "";
    button.hidden = !action;
    button.onclick = () => {
      $("cmsg").hidden = true;
      action();
    };
    $("cmsg").hidden = false;
    msgTimer = setTimeout(() => ($("cmsg").hidden = true), action ? 7000 : 4500);
  }

  const call = async (path, method, body, headers) => {
    const r = await api(path, { method, timeoutMs: 20000, headers, ...(body && { body: JSON.stringify(body) }) }).catch(() => null);
    return { ok: !!(r?.ok && r.data?.ok), code: r?.data?.code || "", status: r?.status || 0, data: r?.data || {} };
  };
  const online = () => {
    if (connected() || demo()) return true;
    say("연결이 끊겨서 저장할 수 없어요. 연결되면 다시 눌러 주세요");
    return false;
  };
  async function load() {
    if (!connected()) {
      hub.render();
      return demo();
    }
    const run = ++seq;
    const r = await call("/api/memos", "GET");
    // A change that is still being saved knows more than this answer.
    if (run !== seq || writing) return true;
    const ok = r.ok && Array.isArray(r.data.items);
    $("mnote").hidden = ok;
    $("mnote").firstChild.textContent = "메모를 불러오지 못했어요";
    if (!ok) return false;
    hub.memos = r.data.items;
    hub.loaded = true;
    settle();
    if (hub.open && !get(hub.open)) hub.shut();
    onChange(hub.memos);
    hub.render();
    return true;
  }
  // Memos from before the board, and ones saved elsewhere, get a place that every device shares.
  function settle() {
    const items = firstPlaces(hub.memos);
    for (const { id, x, y, color } of items) {
      const m = get(id);
      Object.assign(m, { board_x: x, board_y: y, color: m.color ?? color });
    }
    if (!connected()) return;
    for (let i = 0; i < items.length; i += 100) {
      const part = items.slice(i, i + 100);
      call("/api/memos/places", "POST", { only_empty: true, items: part });
    }
  }
  // Changes are sent one after another, so each starts from the version before it.
  function queue(job) {
    if (!connected()) return Promise.resolve({ ok: true });
    writing++;
    seq++;
    const run = tail.then(job).finally(() => writing--);
    tail = run.catch(() => {});
    return run;
  }
  // Sends what `fields` says at that moment. When it fails, `undo` puts the screen back.
  function patch(m, fields, undo) {
    onChange(hub.memos);
    return queue(async () => {
      const r = await call("/api/memos/" + m.id, "PATCH", { ...fields(), expected_updated_at: m.updated_at });
      if (r.ok) {
        m.updated_at = r.data.memo.updated_at;
        return r;
      }
      undo?.();
      return r;
    }).then((r) => {
      if (!r.ok && undo) {
        say(r.code === "VERSION_CONFLICT" ? "다른 곳에서 먼저 바뀌어서 다시 불러왔어요" : "저장하지 못해서 원래대로 돌렸어요");
        load();
      }
      return r;
    });
  }

  Object.assign(hub, { call, fileUrl, get, load, online, patch, queue, say, settle });
}
