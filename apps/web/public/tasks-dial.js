// The dial that picks a tab and the switch that picks an order, by finger and by keyboard.

// The five tabs and their places on the dial.
export const N = ["오늘", "예정", "날짜 없음", "지난", "전체"],
  ring = [0, 1, 2, 4, 3],
  mod = (a, b) => ((a % b) + b) % b;

export function addDial(hub) {
  const { root, $, S } = hub;

  let A = 0,
    raf;
  function turn(a) {
    A = a;
    ring.forEach((t, i) => {
      const r = mod(i * 72 + a + 180, 360) - 180,
        q = (r * Math.PI) / 180,
        b = $("t" + t);
      b.style.transform = `translate(${Math.sin(q) * Math.min(150, $("dial").clientWidth / 2 - 42)}px,${22 - Math.cos(q) * 120}px)`;
      b.style.opacity = Math.abs(r) > 98 ? 0 : 1;
      b.style.visibility = Math.abs(r) > 98 ? "hidden" : "visible";
    });
  }
  const idx = (a) => mod(Math.round(-a / 72), 5);
  function spin(to) {
    cancelAnimationFrame(raf);
    const from = A,
      t0 = performance.now();
    if (matchMedia("(prefers-reduced-motion:reduce)").matches) return turn(to);
    const f = (t) => {
      const p = Math.min(1, (t - t0) / 380),
        e = 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2;
      turn(from + (to - from) * e);
      if (p < 1) raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
  }
  const toTab = (t) => {
      const want = -ring.indexOf(t) * 72,
        to = want + 360 * Math.round((A - want) / 360);
      if (S.tab != t) {
        S.tab = t;
        buzz();
        hub.draw();
      }
      spin(to);
    },
    buzz = () => {
      try {
        navigator.vibrate?.(8);
      } catch {}
    };
  const set = (m) => {
    if (m != S.mode) buzz();
    S.mode = m;
    hub.remember("tasks.sort", m);
    hub.draw();
  };
  $("lbs").innerHTML = N.map(
    (t, i) =>
      `<button class="lb" role="tab" id="t${i}" data-tab="${i}"></button>`,
  ).join("");
  [0, 1, 2].forEach((i) => ($("s" + i).onclick = () => set(i)));
  const keys = (el, f) =>
    (el.onkeydown = (e) => {
      const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (k) {
        e.preventDefault();
        f(k);
      }
    });
  keys($("sw"), (k) => {
    set(Math.max(0, Math.min(2, S.mode + k)));
    $("s" + S.mode).focus();
  });
  keys($("dial"), (k) => {
    toTab(ring[mod(ring.indexOf(S.tab) + k, 5)]);
    $("t" + S.tab).focus();
  });
  let g = null,
    skip = false;
  const D = $("dial"),
    dir = (e) => {
      const b = D.getBoundingClientRect();
      return (
        (Math.atan2(e.clientX - b.left - b.width / 2, b.bottom - e.clientY) *
          180) /
        Math.PI
      );
    };
  D.onpointerdown = (e) => {
    skip = false;
    if (e.target.closest("#push")) return;
    cancelAnimationFrame(raf);
    g = { a: dir(e), sum: 0, v: 0, t: e.timeStamp, tab: S.tab };
  };
  addEventListener("pointermove", (e) => {
    if (!g) return;
    const a = dir(e),
      d = mod(a - g.a + 180, 360) - 180;
    g.a = a;
    g.sum += d;
    g.v = 0.6 * g.v + (0.4 * d) / Math.max(1, e.timeStamp - g.t);
    g.t = e.timeStamp;
    if (Math.abs(g.sum) > 5 && !D.classList.contains("drag"))
      D.classList.add("drag");
    if (D.classList.contains("drag")) {
      turn(A + d);
      const t = ring[idx(A)];
      if (t != S.tab) {
        S.tab = t;
        buzz();
        hub.draw();
      }
    }
  });
  const up = (e) => {
    if (!g) return;
    const from = g.tab,
      v = g.v,
      m = D.classList.contains("drag");
    g = null;
    D.classList.remove("drag");
    if (m) {
      skip = true;
      setTimeout(() => (skip = false), 50);
      toTab(e.type === "pointercancel" ? from : ring[idx(A + Math.max(-60, Math.min(60, v * 110)))]);
    } else toTab(S.tab);
  };
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
  let h = null;
  const W = $("sw");
  W.onpointerdown = (e) => (h = { x: e.clientX, m: S.mode, go: false });
  addEventListener("pointermove", (e) => {
    if (!h) return;
    const w = W.clientWidth / 3,
      p = Math.max(0, Math.min(2, h.m + (e.clientX - h.x) / w));
    if (Math.abs(e.clientX - h.x) > 5) {
      h.go = true;
      W.classList.add("drag");
    }
    if (h.go) {
      if (Math.round(p) != S.mode) set(Math.round(p));
      $("th").style.transform = `translateX(${p * 100}%)`;
    }
  });
  const rel = () => {
    if (!h) return;
    if (h.go) {
      skip = true;
      setTimeout(() => (skip = false), 50);
    }
    h = null;
    W.classList.remove("drag");
    hub.draw();
  };
  addEventListener("pointerup", rel);
  addEventListener("pointercancel", rel);
  root.addEventListener(
    "click",
    (e) => {
      if (skip && e.target.closest("#dial,#sw")) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
  new ResizeObserver(() => turn(A)).observe(D);

  Object.assign(hub, { buzz, toTab, turn });
}
