// Writing a new memo.
import { long } from "./memo-media.js";
import { COLORS, freeSpot, SIZE } from "./memo-model.js";
import { MAP } from "./memo-view.js";

export const LONG = "글이 너무 길어요. 나눠서 저장해 주세요";

export function addWrite(hub) {
  const { root, $, connected, nowFn, onChange } = hub;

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
  hub.held = new Map(); // The files in the field, by the names shown for them.
  hub.after = false; // Saving waits for the files still on their way.
  const written = () => long($("mb").value, hub.held);
  $("save").onclick = async () => {
    const [title, content] = [$("mt").value.trim(), written().trim()];
    const coming = hub.ups.some((u) => !u.memo);
    if (!title && !content && !coming) return $("mt").focus();
    if (sending || !hub.online()) return;
    if (coming) {
      hub.after = true;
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
      hub.held = new Map();
    }
    root.activeElement?.blur();
    hub.center(memo);
    hub.render();
    hub.say("보드에 붙였어요");
  };

  Object.assign(hub, { create, written });
}
