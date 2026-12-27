// Fingers on the board: moving it, zooming, and carrying a memo to a new place or onto another.
import { linked, SIZE } from "./memo-model.js";
import { MAP, MAX } from "./memo-view.js";

const HOLD = 280;

export function addTouch(hub) {
  const { root, $ } = hub;
  Object.assign(hub, { unlink });

  hub.pinching = false; // While two fingers are down the layout must not change under them.

  const brd = $("brd");
  const fingers = new Map();
  let one = null;
  let two = null;
  let hold = 0;
  const at = (e) => {
    const b = brd.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };
  const spread = () => {
    const [a, b] = [...fingers.values()];
    return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  };
  function lift() {
    if (!one?.m || !hub.view || hub.view.z < MAP) return;
    one.up = true;
    hub.drag = one;
    hub.el(one.m.id).classList.add("up");
    navigator.vibrate?.(15);
  }
  function carry(p) {
    const { m, old, start } = one;
    m.board_x = old[0] + (p[0] - start[0]) / hub.view.z;
    m.board_y = old[1] + (p[1] - start[1]) / hub.view.z;
    const pinned = hub.el(m.id);
    pinned.style.left = m.board_x + "px";
    pinned.style.top = m.board_y + "px";
    const [x, y] = [(p[0] - hub.view.x) / hub.view.z, (p[1] - hub.view.y) / hub.view.z];
    one.over = hub.memos.find((o) => o !== m && x > o.board_x + 10 && x < o.board_x + SIZE - 10 && y > o.board_y + 10 && y < o.board_y + SIZE - 10);
    root.querySelectorAll(".hit").forEach((e) => e.classList.remove("hit"));
    if (one.over) hub.el(one.over.id).classList.add("hit");
    hub.drawLines(one.over && [[old[0] + SIZE / 2, old[1] + SIZE / 2], one.over]);
  }
  function putDown(ok) {
    const { m, old, over } = one;
    hub.drag = null;
    if (!ok || over) [m.board_x, m.board_y] = old;
    else [m.board_x, m.board_y] = [Math.round(m.board_x), Math.round(m.board_y)];
    if (ok && over) join(m, over);
    else if (ok && (m.board_x !== old[0] || m.board_y !== old[1])) move(m, old);
    if (hub.stale) hub.load();
    hub.render();
  }
  function move(m, old) {
    if (!hub.online()) return void ([m.board_x, m.board_y] = old);
    const to = [m.board_x, m.board_y];
    hub.queue(() => hub.call("/api/memos/places", "POST", { items: [{ id: m.id, x: to[0], y: to[1] }] })).then((r) => {
      if (r.ok) return;
      if (m.board_x === to[0] && m.board_y === to[1]) [m.board_x, m.board_y] = old;
      hub.render();
      hub.say("자리를 저장하지 못해서 원래대로 돌렸어요");
    });
  }
  function join(a, b) {
    if (linked(a, hub.memos).includes(b) || linked(b, hub.memos).includes(a)) return hub.say("이미 이어진 메모예요");
    if (!hub.online()) return;
    setLinks(a, [...(a.links || []), b.id]);
    hub.say("두 메모를 이었어요", () => unlink(a, b));
  }
  function setLinks(m, links) {
    const old = m.links || [];
    m.links = links;
    return hub.patch(m, () => ({ links: m.links }), () => (m.links = old));
  }
  function unlink(a, b) {
    if (!hub.online()) return () => {};
    const cut = [[a, b], [b, a]].filter(([m, o]) => m.links?.includes(o.id));
    for (const [m, o] of cut) setLinks(m, m.links.filter((id) => id !== o.id));
    hub.render();
    return () => {
      if (!hub.online()) return;
      for (const [m, o] of cut) if (!m.links.includes(o.id)) setLinks(m, [...m.links, o.id]);
      hub.render();
    };
  }

  brd.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button") || (e.pointerType === "mouse" && e.button)) return;
    if (fingers.size >= 2) return;
    if (root.activeElement?.matches("input, textarea")) root.activeElement.blur();
    const p = at(e);
    try {
      brd.setPointerCapture(e.pointerId);
    } catch {}
    fingers.set(e.pointerId, p);
    hub.view ??= { x: 0, y: 0, z: 1 };
    clearTimeout(hold);
    if (fingers.size === 2) {
      if (one?.up) putDown(false);
      one = null;
      hub.pinching = true;
      two = { ...spread(), z: hub.view.z, raw: hub.view.z };
      return;
    }
    const m = hub.get(e.target.closest(".pi")?.dataset.id);
    one = { m, start: p, from: [hub.view.x, hub.view.y], old: m && [m.board_x, m.board_y] };
    if (m) hold = setTimeout(lift, HOLD);
  });
  brd.addEventListener("pointermove", (e) => {
    if (!fingers.has(e.pointerId)) return;
    const p = at(e);
    fingers.set(e.pointerId, p);
    if (two) {
      const s = spread();
      hub.view.x += s.m[0] - two.m[0];
      hub.view.y += s.m[1] - two.m[1];
      two.m = s.m;
      two.raw = (two.z * s.d) / two.d;
      return hub.zoomAt(two.raw, ...s.m);
    }
    if (!one) return;
    if (one.up) return carry(p);
    const [dx, dy] = [p[0] - one.start[0], p[1] - one.start[1]];
    if (!one.pan && Math.hypot(dx, dy) <= 8) return;
    clearTimeout(hold);
    one.pan = true;
    hub.view.x = one.from[0] + dx;
    hub.view.y = one.from[1] + dy;
    hub.look();
  });
  const release = (ok) => (e) => {
    if (!fingers.delete(e.pointerId)) return;
    clearTimeout(hold);
    if (two) {
      const { raw, m } = two;
      two = null;
      one = null;
      hub.pinching = false;
      hub.look();
      if (!hub.memos.length) return;
      if (ok && raw > MAX * 1.08) hub.openMemo(hub.nearest(m).id);
      else if (hub.view.z < MAP) hub.fitMap();
      return;
    }
    if (!one) return;
    if (one.up) putDown(ok);
    else if (ok && !one.pan && one.m) hub.openMemo(one.m.id);
    one = null;
  };
  brd.addEventListener("pointerup", release(true));
  brd.addEventListener("pointercancel", release(false));
  // A tap opens a memo before its click comes, and that click would land on the open memo.
  brd.addEventListener("touchend", (e) => {
    if (!e.target.closest("button") && e.cancelable) e.preventDefault();
  });
  brd.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (!hub.memos.length || hub.drag) return;
    const z = hub.view.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002));
    z > MAX * 1.05 ? hub.openMemo(hub.nearest(at(e)).id) : hub.zoomAt(z, ...at(e));
  }, { passive: false });
  // Focus can make the browser scroll the board by itself. That becomes part of the view.
  brd.addEventListener("scroll", () => {
    const { scrollLeft: x, scrollTop: y } = brd;
    if (!x && !y) return;
    brd.scrollTo(0, 0);
    hub.view = { x: hub.view.x - x, y: hub.view.y - y, z: hub.view.z };
    hub.look();
  });
  brd.addEventListener("contextmenu", (e) => e.preventDefault());
  brd.addEventListener("keydown", (e) => {
    const id = e.target.closest(".pi")?.dataset.id;
    if (!id || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    hub.openMemo(id);
  });
}
