// Drawing the board: the notes, the lines between them, and how near it is looked at.
import { cover, thumb } from "./memo-media.js";
import { card, edges, face, SIZE } from "./memo-model.js";
import { esc } from "./now-model.js";

// Below MAP the board becomes a map of dots; past MAX the nearest memo opens.
const MIN = 0.3;
export const MAP = 0.68;
export const MAX = 2.4;

export function addView(hub) {
  const { $, page, connected } = hub;

  hub.view = null; // Where the board is looking: { x, y, z }.

  let lines = []; // Worked out once for each drawing, so they hold still while a memo is carried.
  const pinPicture = (m) => {
    const c = cover(m.content || "");
    return c ? `<img src="${esc(c.kind === "yt" ? thumb(c.id) : hub.fileUrl(c, "small"))}" alt="" loading="lazy" decoding="async" draggable="false" referrerpolicy="no-referrer">` : "";
  };
  const pin = (m) => {
    const f = face(m);
    const n = lines.filter((e) => e.includes(m) && !(e[2] && e[3])).length;
    return `<div class="pi c${m.color ?? 0}" role="button" tabindex="0" data-id="${esc(m.id)}" aria-label="${esc(f.t)}" style="left:${m.board_x}px;top:${m.board_y}px;--d:${18 + Math.min(5, n) * 7}px"><div class="pt">${pinPicture(m)}<h4>${esc(f.t)}</h4><div class="bd" inert>${card(f.rest)}</div></div><div class="nd" aria-hidden="true"><i></i><span>${esc(f.t)}</span></div></div>`;
  };
  const el = (id) => $("wld").querySelector(`[data-id="${id}"]`);
  hub.drag = null;
  hub.stale = false;
  function render() {
    if (hub.drag) return void (hub.stale = true);
    hub.stale = false;
    $("desk").hidden = !!hub.open;
    $("one").hidden = !hub.open;
    // What is being written or played stays as it is.
    if (hub.open) return hub.draft || page.querySelector("iframe:not([data-auto])") ? undefined : hub.drawOne();
    $("desk").classList.toggle("seek", hub.seeking);
    $("sk").hidden = $("sr").hidden = !hub.seeking;
    if (hub.seeking) hub.drawHits();
    $("wld").querySelectorAll(".pi").forEach((x) => x.remove());
    lines = edges(hub.memos);
    $("wld").insertAdjacentHTML("beforeend", hub.memos.map(pin).join(""));
    $("none").hidden = hub.memos.length > 0 || (connected() && !hub.loaded);
    const n = hub.left().length;
    $("left").hidden = !n;
    $("left").textContent = `확인할 일 ${n}`;
    drawLines();
    if (!hub.memos.length) hub.view = null; // An empty board has no map to be left in.
    else if (!hub.view) return home();
    look();
  }
  function drawLines(extra) {
    const line = (a, b, c = "") => `<line${c} x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}"/>`;
    const mid = (m) => [m.board_x + SIZE / 2, m.board_y + SIZE / 2];
    // Two lines between the same memos lie side by side.
    const beside = ([ax, ay], [bx, by], way) => {
      const d = Math.hypot(bx - ax, by - ay) || 1;
      return ` style="--ox:${((ay - by) / d) * way};--oy:${((bx - ax) / d) * way}"`;
    };
    $("ln").innerHTML = lines.map(([a, b, tag, both]) => line(mid(a), mid(b), (tag ? ' class="tg"' : "") + (both ? beside(mid(a), mid(b), tag ? 3 : -3) : ""))).join("") + (extra ? line(extra[0], mid(extra[1]), ' class="ex"') : "");
  }
  function look() {
    const v = hub.view || { x: 0, y: 0, z: 1 };
    const map = v.z < MAP;
    $("wld").style.transform = `translate(${v.x}px,${v.y}px) scale(${v.z})`;
    $("wld").style.setProperty("--iz", 1 / v.z);
    $("brd").classList.toggle("map", map);
    if (!hub.pinching) $("memo").classList.toggle("full", map);
  }
  const center = (m, z = 1) => {
    hub.view = { x: $("brd").clientWidth / 2 - (m.board_x + SIZE / 2) * z, y: $("brd").clientHeight / 2 - (m.board_y + SIZE / 2) * z, z };
  };
  // The newest memo in the top left corner.
  function home() {
    const m = hub.memos.reduce((a, b) => ((b.created_at || "") > (a?.created_at || "") ? b : a), null);
    hub.view = m ? { x: 14 - m.board_x, y: 14 - m.board_y, z: 1 } : null;
    look();
  }
  function zoomAt(z, x, y) {
    if (!hub.memos.length) return;
    hub.view ??= { x: 0, y: 0, z: 1 };
    z = Math.max(MIN, Math.min(MAX, z));
    const k = z / hub.view.z;
    hub.view = { x: x - (x - hub.view.x) * k, y: y - (y - hub.view.y) * k, z };
    look();
  }
  function fitMap() {
    if (!hub.memos.length) return;
    hub.view = { ...hub.view, z: MAP - 0.02 };
    look(); // The board grows to the whole screen first, then its size is read.
    const xs = hub.memos.map((m) => m.board_x + SIZE / 2);
    const ys = hub.memos.map((m) => m.board_y + SIZE / 2);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const { clientWidth: w, clientHeight: h } = $("brd");
    const z = Math.max(MIN, Math.min(MAP - 0.02, (w - 110) / Math.max(1, x1 - x0), (h - 190) / Math.max(1, y1 - y0)));
    hub.view = { z, x: w / 2 - ((x0 + x1) / 2) * z, y: h / 2 - ((y0 + y1) / 2) * z };
    look();
  }
  function nearest([x, y]) {
    const far = (m) => Math.hypot(hub.view.x + (m.board_x + SIZE / 2) * hub.view.z - x, hub.view.y + (m.board_y + SIZE / 2) * hub.view.z - y);
    return hub.memos.reduce((a, b) => (!a || far(b) < far(a) ? b : a), null);
  }
  const middle = () => [$("brd").clientWidth / 2, $("brd").clientHeight / 2];
  $("zin").onclick = () => {
    if (!hub.memos.length) return;
    if (hub.view.z < MAP) return home();
    const z = hub.view.z * 1.6;
    z > MAX ? hub.openMemo(nearest(middle()).id) : zoomAt(z, ...middle());
  };
  $("zout").onclick = () => {
    if (!hub.memos.length) return;
    hub.view.z * 0.62 < MAP ? fitMap() : zoomAt(hub.view.z * 0.62, ...middle());
  };
  $("back").onclick = home;

  Object.assign(hub, { center, drawLines, el, fitMap, look, middle, nearest, render, zoomAt });
}
