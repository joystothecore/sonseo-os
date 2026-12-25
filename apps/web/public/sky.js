// The sky behind the now card. It follows the real time of day in Korea; sunrise and
// sunset are estimated from the date, so nothing is asked of any server.
const W = 192;
const H = 344;
const HORIZON_TOP = 50;
const HORIZON_BOTTOM = 236;
const BANDS = 26;

const rgb = (c) => `rgb(${c.map(Math.round)})`;
const hex = (s) => [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const clamp = (v) => Math.max(0, Math.min(1, v));

export function sunTimes(ms) {
  const d = new Date(ms + 9 * 3600000);
  const dayOfYear = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000;
  const k = Math.cos((2 * Math.PI * (dayOfYear + 10)) / 365);
  return { hour: d.getUTCHours() + d.getUTCMinutes() / 60, rise: 6.45 + 1.25 * k, set: 18.6 - 1.3 * k };
}

export const isNight = (ms) => {
  const { hour, rise, set } = sunTimes(ms);
  return hour < rise || hour > set;
};

// Three colours, top to horizon, for any hour.
function colours(h, rise, set) {
  const night = ["241a3a", "3b2b55", "5f4169"];
  const keys = [
    [0, night],
    [rise - 1.6, night],
    [rise - 0.5, ["332a5c", "7c5286", "d98a86"]],
    [rise + 0.5, ["5a6cae", "b08cb8", "f2b894"]],
    [rise + 2, ["5a7cc0", "93a6da", "d9cbe0"]],
    [12.5, ["4c74c2", "80a3e0", "bcd0ee"]],
    [set - 2, ["5878bc", "98a2d4", "dcc4cc"]],
    [set - 0.6, ["5560a4", "b27ea8", "f4b07c"]],
    [set + 0.2, ["423a78", "a4587e", "ee8a62"]],
    [set + 1, ["2f2553", "5f3d72", "97547a"]],
    [set + 2.2, night],
    [24, night],
  ];
  let i = 0;
  while (i < keys.length - 2 && h >= keys[i + 1][0]) i++;
  const f = clamp((h - keys[i][0]) / (keys[i + 1][0] - keys[i][0]));
  return [0, 1, 2].map((j) => mix(hex(keys[i][1][j]), hex(keys[i + 1][1][j]), f));
}

// Draws one frame and returns how much of it is day, from 0 to 1.
export function drawSky(c, ms, t = 0) {
  const { hour: h, rise, set } = sunTimes(ms);
  const stops = colours(h, rise, set);
  const at = (y) => {
    const u = clamp((y - HORIZON_TOP) / (HORIZON_BOTTOM - HORIZON_TOP));
    return u < 0.55 ? mix(stops[0], stops[1], u / 0.55) : mix(stops[1], stops[2], (u - 0.55) / 0.45);
  };
  for (let b = 0; b < BANDS; b++) {
    const y0 = Math.floor((b * H) / BANDS);
    const y1 = Math.floor(((b + 1) * H) / BANDS);
    c.fillStyle = rgb(at((y0 + y1) / 2));
    c.fillRect(0, y0, W, y1 - y0);
    if (!b) continue;
    c.fillStyle = rgb(at((y0 + y1) / 2 - H / BANDS));
    for (let x = 0; x < W; x += 2) {
      c.fillRect(x, y0, 1, 1);
      if (x % 4 === 0) c.fillRect(x + 1, y0 + 1, 1, 1);
    }
  }
  const day = clamp(Math.min((h - rise + 0.6) / 1.4, (set + 0.6 - h) / 1.4));
  const night = 1 - day;

  if (night > 0.2) {
    for (let n = 0; n < 70; n++) {
      const x = (n * 73 + 17) % W;
      const y = 28 + ((n * 47) % 170);
      const twinkle = (Math.sin(t / 9 + n * 1.7) + 1) / 2;
      c.fillStyle = `rgba(255,250,235,${(night - 0.2) * (0.35 + 0.6 * twinkle * (n % 3 ? 0.6 : 1))})`;
      c.fillRect(x, y, 1, 1);
      if (n % 13 === 0) {
        c.fillRect(x - 1, y, 3, 1);
        c.fillRect(x, y - 1, 1, 3);
      }
    }
  }

  const disc = (x, y, r, colour) => {
    c.fillStyle = colour;
    for (let j = -r; j <= r; j++) {
      const w = Math.floor(Math.sqrt(r * r - j * j + r * 0.6));
      c.fillRect(Math.round(x - w), Math.round(y + j), w * 2 + 1, 1);
    }
  };
  const arc = (u) => [26 + u * 140, 98 + 100 * Math.abs(2 * u - 1) ** 7];
  if (h > rise - 0.5 && h < set + 0.5) {
    const u = (h - rise + 0.4) / (set - rise + 0.8);
    const [x, y] = arc(u);
    disc(x, y, 17, "rgba(255,236,180,.13)");
    disc(x, y, 12, "rgba(255,236,180,.22)");
    disc(x, y, 7, rgb(mix([255, 244, 200], [255, 170, 110], 1 - Math.sin(clamp(u) * Math.PI))));
  } else {
    const [x, y] = arc(((h - set + 24) % 24) / ((rise - set + 24) % 24));
    disc(x, y, 16, "rgba(255,230,180,.07)");
    disc(x, y, 11, "rgba(255,230,180,.09)");
    c.fillStyle = "#f6e2ae";
    for (let j = -7; j <= 7; j++)
      for (let q = -7; q <= 7; q++)
        if (q * q + j * j <= 52 && (q + 4) ** 2 + (j + 2) ** 2 > 49)
          c.fillRect(Math.round(x + q), Math.round(y + j), 1, 1);
  }

  const drift = t / 14 + h * 40;
  for (const [from, y, size, alpha] of [[0, 96, 1, 0.5], [90, 126, 1.3, 0.38], [150, 170, 0.9, 0.45], [40, 196, 1.5, 0.3]]) {
    const x = ((from + drift * (0.6 + size * 0.3)) % (W + 50)) - 45;
    c.fillStyle = `rgba(${Math.round(150 + 100 * day)},${Math.round(125 + 115 * day)},${Math.round(165 + 80 * day)},${alpha * (0.35 + 0.65 * day)})`;
    for (const [p, q, w] of [[6, 0, 10], [2, 2, 22], [0, 4, 30], [4, 6, 20]])
      c.fillRect(Math.round(x + p * size), y + q, w * size, 2);
  }

  // The neighbourhood far away, with lit windows after dark.
  c.fillStyle = rgb(mix(at(230), [40, 26, 62], 0.5));
  for (let x = 0; x < W; x++) {
    const y = 212 + Math.round(5 * Math.sin(x / 19) + 3 * Math.sin(x / 7 + 2));
    c.fillRect(x, y, 1, H - y);
  }
  const near = rgb(mix(at(236), [30, 18, 50], 0.78));
  for (let n = 0; n < 16; n++) {
    const x = n * 12 + 3;
    const y = 208 - ((n * 37) % 22);
    c.fillStyle = near;
    c.fillRect(x, y, 8 + ((n * 5) % 4), H - y);
    if (night <= 0.35) continue;
    c.fillStyle = `rgba(255,217,130,${night * 0.8})`;
    for (let a = 0; a < 2; a++)
      for (let b = 0; b < 6; b++)
        if ((n * 7 + a * 3 + b * 5) % 4 < (h > 1 && h < 5.5 ? 1 : 2)) c.fillRect(x + 2 + a * 4, y + 4 + b * 5, 2, 2);
  }
  // A shooting star now and then.
  const q = (t + 200) % 260;
  if (night > 0.7 && q < 9) {
    c.fillStyle = "rgba(255,250,235,.9)";
    for (let j = 0; j < 6; j++) c.fillRect(70 + q * 7 - j * 2, 62 + q * 4 - j, 2, 1);
  }
  return day;
}

// Moves only while the card is on screen, and stands still when less motion is asked for.
export function mountSky({ canvas, frame, shade, nowFn }) {
  const c = canvas.getContext?.("2d");
  if (!c) return { destroy() {} };
  let t = 0;
  let timer = null;
  let seen = true;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const draw = () => {
    const day = drawSky(c, nowFn(), t);
    frame.style.filter = `brightness(${1 + 0.55 * day}) saturate(${1 + 0.1 * day})`;
    shade.style.opacity = String(0.4 + 0.6 * day);
  };
  const run = () => {
    clearInterval(timer);
    timer = null;
    if (!seen || document.hidden) return;
    draw();
    timer = setInterval(() => {
      if (!still.matches) t++;
      draw();
    }, still.matches ? 60_000 : 160);
  };
  const watch = new IntersectionObserver((list) => {
    seen = list.at(-1).isIntersecting;
    run();
  });
  watch.observe(canvas);
  document.addEventListener("visibilitychange", run);
  still.addEventListener?.("change", run);
  run();
  return {
    destroy() {
      clearInterval(timer);
      watch.disconnect();
      document.removeEventListener("visibilitychange", run);
      still.removeEventListener?.("change", run);
    },
  };
}
