// The garden (one month of pots), the forest (one tree a day) and the mountain (one year of
// trees). Loaded the first time the garden is opened. Nothing here moves: each view is drawn
// once, and again only when its data or the window changes.
import { dayPlantData, daysInMonth, kstDateAdd, kstDayOfWeek, monthData, yearData } from "./now-model.js";
import { stageOf } from "./pixel-plants.js";
import { plantImage } from "./pixel-ui.js";

const pad = (n) => String(n).padStart(2, "0");
const WEEK = "일월화수목금토";
const LOADING = "지난 기록을 불러오는 중이에요";
const FAILED = "지난 기록을 불러오지 못했어요";

// ---- Words ----
export function plantWords(done, total) {
  const stage = stageOf(done, total);
  if (!done) return "쉬어 간 날이에요";
  if (done >= total) return total > 5 ? "꽃과 열매가 가득해요" : "풍성하게 다 자랐어요";
  if (stage > 10) return "열매가 열렸어요";
  if (stage > 6) return `꽃이 ${["두", "세", "네", "다섯"][stage - 7]} 송이 피었어요`;
  return ["", "씨앗을 심었어요", "새싹이 났어요", "줄기가 자랐어요", "잎이 났어요", "풍성해졌어요", "첫 꽃이 피었어요"][stage];
}

// ---- Places ----
const FOREST_ROWS = { 28: [7, 6, 5, 4, 3, 2, 1], 29: [7, 6, 6, 4, 3, 2, 1], 30: [7, 7, 6, 4, 3, 2, 1], 31: [7, 7, 6, 5, 3, 2, 1] };

// Middle and foot of each day's tree, on a sheet 412 wide with the ground at 752.
export function forestPlaces(len) {
  const out = [];
  FOREST_ROWS[len].forEach((count, row) => {
    for (let i = 0; i < count; i++) {
      out.push({ day: out.length + 1, row, x: 206 + (i - (count - 1) / 2) * 52, y: 761 - row * 54 - (i % 2) * 7 });
    }
  });
  return out;
}

// Middle and top of each day's tree, on a sheet 390 wide with the ground at 704.
export function yearPlaces(len) {
  const out = [];
  for (let row = 0; out.length < len; row++) {
    const count = Math.min(row > 21 ? 3 : 27 - row, len - out.length);
    for (let i = 0; i < count; i++) {
      out.push({ row, x: 174 + (i - (count - 1) / 2) * 11.6, y: 669.6 - row * 18.36 - ((i + row) % 2) * 3 });
    }
  }
  return out;
}

// ---- The phone's own bars ----
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
// The background's colour at height y: the sky's gradient down to `ground`, then the ground.
export function edgeColour({ stops, height, ground, soil }, y) {
  if (y >= ground) return soil.toLowerCase();
  const at = Math.max(0, Math.min(1, y / height));
  const i = Math.max(1, stops.findIndex(([stop]) => stop >= at));
  const [from, a] = stops[i - 1];
  const [to, b] = stops[i];
  const part = (at - from) / (to - from);
  const end = channels(b);
  return `#${channels(a).map((v, k) => Math.round(v + (end[k] - v) * part).toString(16).padStart(2, "0")).join("")}`;
}

// The app paints the bars above and below the page; a browser follows theme-color at the top.
// Called without colours it puts the usual ones back.
export function mountBars(phone = globalThis.SonseoPhone, meta = document.querySelector('meta[name="theme-color"]')) {
  const usual = meta?.content || "#332844";
  let last = `${usual}${usual}`;
  return (top = usual, bottom = usual) => {
    if (last === top + bottom) return;
    last = top + bottom;
    if (meta) meta.content = top;
    if (typeof phone?.bars === "function") phone.bars(top, bottom);
  };
}

// ---- Drawings ----
const PINE = `......................
..........oo..........
.........oaao.........
........ocaaao........
........ocaaao........
.......occaaabo.......
.......occaaabo.......
......oaacaaabbo......
......obccaaabbo......
......occcaaabbo......
.....occccaaabbbo.....
....oaaaacaaabbbbo....
....obbbccaaabbbbo....
.....oocccaaabboo.....
.....occccaaabbbo.....
....occcccaaabbbbo....
...oaaaaecaaaebbbbo...
..obbbbcecaaaebbbbbo..
...oocppcceeabppboo...
...occccccaaabbbbbo...
..oaaaaaaaaaabbbbbbo..
.obbbbbbbbbbbbbbbbbbo.
..ooooooootuoooooooo..
.........otuo.........
.........otuo.........
..........oo..........`.split("\n");
const ROUND = `......................
......................
.........oooo.........
.......ooccccoo.......
......occcccccco......
.....occccccccaao.....
.....occccccaaaao.....
....occcccaaaaaaao....
....occccaaaaaaaao....
...ooccccaaaaccccoo...
..occcccccacccccccao..
..occccccccccccccaao..
.occccccccccccaaaaaao.
.occcaaccccccaaaaaaao.
.occaacccccaaaaaaaabo.
.oaaaacccaaaaaaaaabbo.
..oaaacceaaaaeabbbbo..
..oaaaaaeaaaaebbbbbo..
...oobppaaeebbppboo...
.....ooaaabbbbboo.....
.......oobbbboo.......
.........otuo.........
.........otuo.........
.........otuo.........
.........otuo.........
..........oo..........`.split("\n");
// Where the flowers sit: pink from the first flower, lilac as well from the second.
const FLOWERS = new Map([
  [PINE, [[[10, 6], [13, 11], [7, 13], [9, 18]], [[13, 7], [14, 16], [6, 17]]]],
  [ROUND, [[[10, 5], [14, 11], [6, 12], [10, 15]], [[13, 7], [14, 16], [6, 17]]]],
]);
const STUMP = `.ooooo...
osssssoo.
ouueuueo.
pttuuuup.
ottuuuuo.
.ooooo...`.split("\n");
const TINY = [".....o.....", "....oco....", "...ocaao...", "..occaaao..", "...ocaao...", "..occaaao..", ".occcaaaao.", "occccaaaaao", ".....a.....", ".....a....."];
const MOON = ["....oooo....", "..oommmo....", ".ommmmo.....", ".ommmo......", "ommmmo......", "ommmmo......", "omeemmo.....", "omppmmmmooo.", ".ommemmmmmo.", ".ommmmmmmmo.", "..oommmmoo..", "....oooo...."];
const CLOUD = ["......ccccc.....", "....cccccccc....", "..cccccccccccc..", "cccccccccccccccc", "ccccceecceeccccc", "cccppccccccppccc", "..cccccccccccc.."];
const SKY_INK = { o: "#1E1030", m: "#FFF1C9", e: "#2E2145", p: "#FF9FCB", c: "#E4D5FA" };
// Nearest row first. o outline, a middle, b shade, c light.
const LEAVES = [
  { a: "#6FD3B0", b: "#3A9C93", c: "#C4F5D9", o: "#123A45" },
  { a: "#52B39C", b: "#2F7D7E", c: "#9FDCC8", o: "#10303F" },
  { a: "#449690", b: "#2A6470", c: "#84C4BC", o: "#0F2838" },
];
const BARK = { t: "#8A5B4E", u: "#6B443B", e: "#1E1030", p: "#FF9FCB" };
const PETALS = [["#FFE3F6", "#F59AD8", "#B8479F"], ["#F0E4FF", "#B78BFF", "#6E45D6"]];
const TINY_INK = [
  { o: "#132A3C", a: "#4FB8A0", c: "#C4F5D9" },
  { o: "#132A3C", a: "#3A8E9A", c: "#9FD6E8" },
];
const SIZE = [2.7, 2.8, 2.9, 3, 3.1, 3.2, 3.3];
const FAR = "abbbcccccddddddddddddcccccbbbaaa9988777778888999999aaaaaaaaaaaaaaaa9999998889aabbcccdddeeeeeeeeeee";
const NEAR = "66666666666555555666667777777788888888888888888888777777776666666666677777777777777777666666655554";
const RIDGE_FAR = [30, 31, 33, 34, 35, 34, 33, 33, 35, 37, 39, 41, 41, 39, 37, 36, 34, 35, 35, 36, 37, 37, 38, 38, 39, 39, 39, 38, 38, 37, 37, 36, 36, 37, 38, 40, 42, 43, 43, 42, 40, 39, 37, 38, 39, 40, 39, 38, 37];
const RIDGE_NEAR = [19, 21, 23, 24, 26, 27, 26, 25, 24, 23, 23, 24, 25, 26, 28, 29, 30, 29, 28, 27, 26, 25, 24, 23, 21, 20, 19, 18, 17, 18, 18, 19, 19, 20, 20, 21, 21, 22, 22, 23, 23, 24, 24, 25, 26, 27, 28, 28, 29, 30, 31, 32, 32, 32, 31, 30, 28, 27, 26, 26, 27, 28, 28, 29, 30];

const chance = (i) => {
  const v = Math.sin(i * 127.1 + 3.7) * 43758.5;
  return v - Math.floor(v);
};

// Paints blocks with edges on whole device pixels, so nothing blurs at any scale.
function painter(ctx, dpr) {
  const at = (v) => Math.round(v * dpr);
  const box = (x, y, w, h, colour) => {
    ctx.fillStyle = colour;
    ctx.fillRect(at(x), at(y), at(x + w) - at(x), at(y + h) - at(y));
  };
  const art = (rows, x, y, s, ink) => {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; ) {
        const colour = ink[row[i]];
        let n = i + 1;
        while (n < row.length && ink[row[n]] === colour) n++;
        if (colour) box(x + i * s, y + j * s, (n - i) * s, s, colour);
        i = n;
      }
    });
  };
  // A tree with its foot at (x, y), as rich as the pot of the same day.
  const tree = (rows, x, y, k, stage, row) => {
    const left = x - 11 * k;
    const top = y - 26 * k;
    art(rows, left, top, k, { ...LEAVES[Math.min(row, 2)], ...BARK });
    FLOWERS.get(rows).slice(0, Math.max(0, stage - 5)).forEach((spots, kind) => {
      for (const [i, j] of spots) {
        [[0, 0, 0], [1, 0, 1], [0, 1, 1], [1, 1, 2]].forEach(([dx, dy, tone]) => {
          if ("abc".includes(rows[j + dy][i + dx])) box(left + (i + dx) * k, top + (j + dy) * k, k, k, PETALS[kind][tone]);
        });
      }
    });
  };
  // A skyline that repeats, mirrored, for as far as the window goes.
  const ridge = (tops, step, unit, base, mid, width, colour) => {
    const n = tops.length;
    const first = -Math.ceil(mid / step);
    for (let i = first; mid + i * step < width; i++) {
      const k = (((i + (n >> 1)) % (2 * n)) + 2 * n) % (2 * n);
      const h = tops[k < n ? k : 2 * n - 1 - k] * unit;
      box(mid + i * step, base - h, step, h, colour);
    }
  };
  const stars = (width, height, from, taken = () => false) => {
    const count = Math.min(90, Math.round((width * (height - from)) / 9000));
    for (let i = 0; i < count; i++) {
      const x = chance(i) * width;
      const y = from + chance(i + 300) * (height - from);
      if (taken(x, y) || (y < 215 && Math.abs(x - width / 2 + 60) < 160)) continue; // not behind the words
      if (i % 4) box(x, y, 3, 3, "#D9C2F5AA");
      else {
        box(x, y - 3, 3, 9, "#FFE08A");
        box(x - 3, y, 9, 3, "#FFE08A");
      }
    }
  };
  const text = (words, x, y, colour) => {
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.font = `12px ${getComputedStyle(ctx.canvas).fontFamily}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = colour;
    ctx.fillText(words, x, y);
    const w = ctx.measureText(words).width;
    ctx.restore();
    return w;
  };
  const flag = (x, y, s) => {
    box(x, y, 2 * s, 26 * s, "#FFE6A8");
    [8, 12, 14, 12, 8].forEach((w, i) => box(x + 2 * s, y + (2 + 2 * i) * s, w * s, 2 * s, "#FFE6A8"));
  };
  return { box, art, tree, ridge, stars, text, flag };
}

// ---- Screen ----
export function mountGarden(root, { getToday, getStats, load, onClose }) {
  root.innerHTML = `<div class="gw"><canvas id="gcv" aria-hidden="true"></canvas><div class="pg"><div class="ph"><button class="home" type="button" data-g="close">처음으로</button><div class="pt3" role="tablist" aria-label="정원 보기">${["정원", "산", "산맥"]
    .map((label, i) => `<button type="button" role="tab" data-gv="${i}">${label}</button>`)
    .join("")}</div><div class="gt2"><h2 id="gh"></h2><button id="gmo" type="button" data-g="month"></button></div><p id="gp"></p></div><div id="sc"></div><div id="gc"></div></div></div>`;
  const $ = (s) => root.querySelector(s);
  const wrap = $(".gw");
  const canvas = $("#gcv");
  const scene = $("#sc");
  let view = 0;
  let back = 0;
  let picked = "";
  let days = new Map();
  let state = "loading";
  let turn = 0;
  let ground = null;
  const bars = mountBars();
  const matchBars = () => {
    if (root.open && ground) bars(edgeColour(ground, root.scrollTop), edgeColour(ground, root.scrollTop + root.clientHeight - 1));
  };

  const note = (ready) => (state === "failed" ? FAILED : state === "loading" ? LOADING : ready);
  const monthOf = (today) => (back ? kstDateAdd(`${today.slice(0, 7)}-01`, -1).slice(0, 7) : today.slice(0, 7));
  const statsLine = (p) => (p.total > p.done ? `${p.total}개 중 ${p.done}개 끝냄` : `${p.done}개 끝냄`);
  const longDay = (d) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일`;

  function lights(p, most) {
    const n = Math.min(p.total, most);
    const on = Math.min(p.done, n);
    return `<i class="li" aria-hidden="true">${'<b class="on"></b>'.repeat(on)}${"<b></b>".repeat(n - on)}</i>`;
  }
  const plantPic = (p, w) =>
    `<img src="/assets/icons/plant-${plantImage(stageOf(p.done, p.total), p.done > 0 && p.done >= p.total)}.svg" width="${w}" height="${w * 1.25}" alt="">`;

  // ---- Garden: a month of pots ----
  function garden(today, stats) {
    const ym = monthOf(today);
    const info = monthData(ym, today, days, stats);
    const [year, month] = ym.split("-").map(Number);
    const len = daysInMonth(year, month);
    if (picked.slice(0, 7) !== ym) picked = back ? `${ym}-${pad(info.trees.at(-1) || len)}` : today;
    $("#gh").textContent = `${month}월의 정원`;
    $("#gmo").textContent = back ? "이번 달 보기" : "지난달 보기";
    $("#gp").textContent = note(
      info.trees.length ? `${info.trees.length}포기가 자랐고, 불빛 ${info.done}개가 켜졌어요` : "하나를 끝내면 첫 식물이 자라요",
    );
    const lead = (kstDayOfWeek(`${ym}-01`) + 6) % 7;
    const weeks = Math.ceil((lead + len) / 7);
    const open = Math.floor((lead + Number(picked.slice(8)) - 1) / 7);
    let html = "";
    for (let w = 0; w < weeks; w++) {
      const list = Array.from({ length: 7 }, (_, i) => w * 7 + i - lead + 1).filter((d) => d > 0 && d <= len);
      const waiting = `${ym}-${pad(list[0])}` > today;
      const cells = list
        .map((d) => {
          const day = `${ym}-${pad(d)}`;
          const col = `style="grid-column:${((lead + d - 1) % 7) + 1}"`;
          const name = w === open ? `${d} ${WEEK[kstDayOfWeek(day)]}` : d;
          if (day > today || (info.start && day < info.start) || (!info.start && day < today))
            return `<span class="wt" ${col}><i></i><small>${name}</small></span>`;
          const p = dayPlantData(day, today, days, stats);
          return `<button type="button" data-day="${day}" ${col} aria-pressed="${day === picked}"${day === today ? ' class="td"' : ""} aria-label="${longDay(day)}${day === today ? ", 오늘" : ""}, ${p.done ? statsLine(p) : "쉬어 간 날"}">${plantPic(p, w === open ? 54 : 38)}${lights(p, 10)}<small>${name}</small></button>`;
        })
        .join("");
      html += `<div class="wk${w === open ? " op" : ""}${waiting ? " no" : ""}" style="--far:${waiting || w >= open ? 0 : open - w}">${cells}</div>`;
    }
    const left = back ? 0 : len - Number(today.slice(8));
    scene.className = "g";
    scene.style.minHeight = "";
    scene.innerHTML = `<div class="gd">${html}${left ? `<p>아직 심기 전인 ${left}일</p>` : ""}</div>`;

    const p = dayPlantData(picked, today, days, stats);
    const before = state !== "ready" || (picked !== today && !(info.start && picked >= info.start));
    const words = picked === today && !p.done ? (p.total ? "아직 흙이에요" : "오늘은 빈 화분이에요") : plantWords(p.done, p.total);
    const more = picked !== today
      ? p.done ? "" : "빈 화분도 정원의 한 자리예요"
      : p.total > p.done ? `${p.total - p.done}개 남았어요` : p.total ? "" : "할 일을 추가하면 자라기 시작해요";
    $("#gc").hidden = before && picked !== today;
    $("#gc").innerHTML = `<div class="gpl">${plantPic(p, 84)}${lights(p, 14)}</div><div><small>${longDay(picked)} ${WEEK[kstDayOfWeek(picked)]}요일</small><h3>${words}</h3>${p.done ? `<b>${statsLine(p)}</b>` : ""}${more ? `<small>${more}</small>` : ""}</div>`;
  }

  // ---- Forest and mountain: words around the drawing ----
  function forest(today, stats) {
    const info = monthData(today.slice(0, 7), today, days, stats);
    const p = dayPlantData(today, today, days, stats);
    $("#gh").textContent = `${Number(today.slice(5, 7))}월의 숲`;
    $("#gp").innerHTML = note(
      `하루 한 그루가 모여 산이 되고 있어요${info.trees.length ? `<br>지금 ${info.trees.length}그루` : ""}${info.rests.length ? `, 쉬어 간 날 ${info.rests.length}일` : ""}`,
    );
    $("#gc").innerHTML = `<canvas width="66" height="78" aria-hidden="true"></canvas><div><small>${longDay(today)}${p.total ? ` · ${statsLine(p)}` : ""}</small><h3 class="fw">${p.done ? "숲이 한 그루 더 넓어졌어요" : "하나를 끝내면 한 그루 자라요"}</h3></div>`;
    const small = $("#gc canvas");
    const pen = small.getContext("2d");
    if (pen) painter(pen, 1).tree(Number(today.slice(8)) % 3 ? PINE : ROUND, 33, 78, 3, stageOf(p.done, p.total), 0);
    if (!p.done) small.classList.add("dim");
    return info;
  }
  function mountain(today, stats) {
    const info = yearData(today, days, stats);
    const part = info.passed / info.len;
    $("#gh").textContent = `${info.year}년 산맥`;
    $("#gp").textContent = note(info.treeCount ? `지금까지 나무 ${info.treeCount}그루` : "하나를 끝내면 첫 나무가 자라요");
    $("#gc").innerHTML = `<div class="gy"><header><h3>올해 ${Math.round(part * 100)}%</h3><b>${info.passed}/${info.len}일</b></header><i class="gb" aria-hidden="true">${Array.from({ length: 12 }, (_, i) => `<s style="--v:${Math.round(Math.max(0, Math.min(1, part * 12 - i)) * 100)}%"></s>`).join("")}</i><small>산의 아래부터 1월, 빈틈은 쉬어 간 날</small></div>`;
    return info;
  }
  // ---- Drawing ----
  const NEED = [0, 432, 486];
  function paint(today, stats, info) {
    const W = wrap.clientWidth;
    let s = 1;
    if (view) {
      const unit = view === 1 ? 412 : 390;
      scene.className = view === 1 ? "m" : "y";
      scene.innerHTML = "";
      const most = W / unit;
      scene.style.minHeight = `${NEED[view] * Math.min(most, 0.86)}px`;
      s = Math.min(most, scene.clientHeight / NEED[view], 1.7);
    }
    const H = Math.max(wrap.offsetHeight, root.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const P = painter(ctx, dpr);
    const sky = (stops, h, from, soil) => {
      ground = { stops, height: h, ground: from, soil };
      const g = ctx.createLinearGradient(0, 0, 0, h * dpr);
      stops.forEach(([at, colour]) => g.addColorStop(at, colour));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, canvas.width, Math.round(h * dpr));
    };
    const mid = W / 2;
    const base = scene.offsetTop + scene.offsetHeight;
    const right = mid + Math.min(W, 440) / 2;

    if (!view) {
      const soil = scene.firstElementChild.offsetTop + 10;
      sky([[0, "#1C1430"], [0.55, "#3B2F4E"], [1, "#8A67AE"]], soil, soil, "#453359");
      P.stars(W, soil - 70, 20);
      P.ridge([...FAR].map((c) => parseInt(c, 16)), 4, 4, soil, mid, W, "#6A5391");
      P.ridge([...NEAR].map((c) => parseInt(c, 16)), 4, 4, soil, mid, W, "#4F3D6E");
      P.box(0, soil, W, H - soil, "#453359");
    } else if (view === 1) {
      const X = (x) => mid + (x - 206) * s;
      const Y = (y) => base + (y - 756) * s;
      sky([[0, "#1C1430"], [0.45, "#4A3768"], [1, "#2A1F42"]], H, Y(752), "#241A38");
      P.stars(W, base - 90 * s, 20, (x, y) => y > Y(330) && Math.abs(x - mid) < 200 * s);
      P.box(0, Y(752), W, H - Y(752), "#241A38");
      for (let i = 0; i * 12 < W; i++) P.box(i * 12, Y(752) - 4, 4, 4, "#241A38");
      const places = forestPlaces(info.len);
      const now = Number(today.slice(8));
      const ghost = new Path2D("M10 1l4 7h-2l5 7h-3l5 6h-8v4h-2v-4h-8l5-6h-3l5-7h-2z");
      for (const { day, row, x, y } of places.reverse()) {
        const p = info.days[day - 1];
        if (day === now) {
          const g = ctx.createRadialGradient(X(x) * dpr, Y(y - 43) * dpr, 0, X(x) * dpr, Y(y - 43) * dpr, 58 * s * dpr);
          g.addColorStop(0, "#FFE6A899");
          g.addColorStop(1, "#FFE6A800");
          ctx.fillStyle = g;
          ctx.fillRect(X(x - 58) * dpr, Y(y - 101) * dpr, 116 * s * dpr, 116 * s * dpr);
        }
        if (p?.done) {
          const stage = stageOf(p.done, p.total);
          const k = (stage > 6 ? 3.5 : SIZE[stage]) * s;
          P.tree(day % 3 ? PINE : ROUND, X(x), Y(y), k, stage, row);
        } else if (p && day !== now) {
          const k = 2.7 * s;
          P.art(STUMP, X(x) - 4.5 * k, Y(y) - 7 * k, k, { ...BARK, o: "#0F2838", s: "#B48A9C" });
        } else {
          ctx.save();
          const k = (60 / 22) * s * dpr;
          ctx.setTransform(k, 0, 0, k, X(x - 30) * dpr, Y(y - 71) * dpr);
          ctx.fillStyle = "#C9A2F214";
          ctx.strokeStyle = "#C9A2F288";
          ctx.lineWidth = 1.2;
          ctx.fill(ghost);
          ctx.stroke(ghost);
          ctx.restore();
        }
      }
      P.flag(X(205), Y(340), s);
      P.text(`${info.len}일, 숲이 산이 되는 날`, X(227), Y(350), "#EAE2EE");
      const left = info.len - now;
      if (left) P.text(`앞으로 ${left}그루`, X(35), Y(465), "#CBBBDD");
      const spot = places.find((q) => q.day === now);
      // The last day stands under the flag, so its word goes beside the tree.
      if (left) P.text("오늘 ↓", X(spot.x) - 16, Y(spot.y - 98), "#FFE08A");
      else P.text("오늘 →", X(spot.x - 78), Y(spot.y - 43), "#FFE08A");
    } else {
      const X = (x) => mid + (x - 195) * s;
      const Y = (y) => base + (y - 706) * s;
      sky([[0, "#1C1430"], [0.4, "#6B4F91"], [1, "#251A3A"]], H, Y(704), "#2E2145");
      P.stars(W, base - 330 * s, 20, (x, y) => y > Y(225) && Math.abs(x - mid) < 195 * s);
      P.ridge(RIDGE_FAR, 8 * s, 8 * s, Y(704), mid, W, "#57427A");
      P.ridge(RIDGE_NEAR, 6 * s, 6 * s, Y(704), mid, W, "#43305F");
      P.box(0, Y(704), W, H - Y(704), "#2E2145");
      P.box(0, Y(704), W, 2, "#7D5C92");
      P.art(CLOUD, X(26), Y(292), 4 * s, SKY_INK);
      const places = yearPlaces(info.len);
      const rowEnd = [];
      places.forEach(({ row, x, y }, i) => {
        rowEnd[row] = Math.max(rowEnd[row] || 0, x);
        const p = info.days[i];
        if (p?.done) {
          const month = info.monthOf[i];
          const ink = TINY_INK[(month - 1) % 2];
          P.art(TINY, X(x - 8.8), Y(y), 1.6 * s, ink);
          if (stageOf(p.done, p.total) > 5) P.box(X(x), Y(y + 4.8), 1.6 * s, 1.6 * s, "#F59AD8");
        } else if (p && i + 1 < info.passed) {
          P.box(X(x - 1.6), Y(y + 9.6), 3.2 * s, 3.2 * s, "#A98BC4");
        } else {
          [1.6, 4.8, 8].forEach((w, j) => P.box(X(x - w / 2), Y(y + 6 + j * 3.2), w * s, 1.6 * s, "#E6DFF0AA"));
        }
      });
      const best = info.months.findIndex((m) => m.trees && m.trees === Math.max(...info.months.map((x) => x.trees)));
      info.months.forEach((m, i) => {
        const { row, y } = places[m.middle];
        const top = i === best;
        const at = Y(y + 5);
        P.box(X(rowEnd[row] + 10), at, X(336) - X(rowEnd[row] + 10), 2, top ? "#FFE08A" : "#C9A2F288");
        P.text(`${i + 1}월${m.trees ? ` ${m.trees}` : ""}`, X(339), at + 1, top ? "#FFE08A" : m.trees ? "#EAE2EE" : "#CBBBDD");
      });
      P.flag(X(173), Y(230), s);
      P.text("12월 31일 정상", X(196), Y(236), "#EAE2EE");
    }
    P.art(MOON, right - 97, 46, 5, SKY_INK);
    matchBars();
  }

  function draw() {
    if (!root.open) return;
    const today = getToday();
    const stats = getStats(today);
    for (const b of root.querySelectorAll("[data-gv]")) {
      const on = Number(b.dataset.gv) === view;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
    }
    $("#gmo").hidden = view !== 0;
    $("#gc").hidden = false;
    paint(today, stats, [garden, forest, mountain][view](today, stats));
  }

  async function refresh() {
    const mine = ++turn;
    const today = getToday();
    state = "loading";
    days = new Map();
    draw();
    const list = await load(today);
    if (mine !== turn || !root.open) return;
    state = list ? "ready" : "failed";
    days = new Map((list || []).map((d) => [d.day, d]));
    draw();
  }

  root.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.g === "close") return root.close();
    if (b.dataset.g === "month") {
      back ^= 1;
      picked = "";
    } else if (b.dataset.gv) view = Number(b.dataset.gv);
    else if (b.dataset.day) picked = b.dataset.day;
    draw();
    if (b.dataset.gv) {
      root.scrollTop = 0;
      matchBars();
    }
    if (b.dataset.day) scene.querySelector(`[data-day="${picked}"]`)?.focus({ preventScroll: true });
  };
  root.onkeydown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: 2 }[e.key];
    if (!step || !e.target.closest("[data-gv]")) return;
    view = (view + step) % 3;
    draw();
    root.querySelector(`[data-gv="${view}"]`).focus();
  };
  root.onscroll = matchBars;
  root.onclose = () => {
    turn += 1;
    ground = null;
    bars();
    canvas.width = canvas.height = 0; // gives the picture's memory back
    scene.innerHTML = "";
    onClose?.();
  };

  return {
    open() {
      view = back = 0;
      picked = "";
      if (!root.open) root.showModal();
      root.scrollTop = 0;
      // The labels in the picture need the font before they are drawn.
      document.fonts?.load(`12px ${getComputedStyle(canvas).fontFamily}`).then(() => view && draw(), () => {});
      return refresh();
    },
    draw,
  };
}
