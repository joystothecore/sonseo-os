// Pixel drawings used by the today card and the running screens.
import { esc } from "./now-model.js";

const PALETTE = { k: "#1e1030", w: "#f4eef8", p: "#c586ff", d: "#7438ad", y: "#ffe08a", g: "#6fd3b0", G: "#3f9c84", r: "#ff9fcb", b: "#7fb2f0", B: "#4b78c8", n: "#a0705a", o: "#f2a06b" };
const ART = {
  game: ["게임", [
    "............",
    "..kkkkkkkk..",
    ".kppppppppk.",
    "kppwpppprppk",
    "kpwwwppppgpk",
    "kppwpppbpppk",
    "kpppkkkkpppk",
    "kppk....kppk",
    ".kk......kk.",
  ]],
  farm: ["농장", [
    "...kk..kk...",
    "..kggkkggk..",
    ".kgggggggGk.",
    "..kkgGgGkk..",
    "....kGGk....",
    "..kkkGGkkk..",
    ".knnnnnnnnk.",
    ".knonnonnnk.",
    "..kkkkkkkk..",
  ]],
  seaside: ["바다집", [
    ".....kkkkkk.",
    ".....kppppk.",
    ".....kywypk.",
    ".....kppppk.",
    ".yy..kwywpk.",
    "yyyy.kppppk.",
    ".yy..kywypk.",
    "kkkkkkppppkk",
    "kbbwwbbbbwwk",
    "kBBBBBwwBBBk",
    "kBwwBBBBBBBk",
    "kkkkkkkkkkkk",
  ]],
  home: ["집", [
    ".....kk.....",
    "....krrk....",
    "...krrrrk...",
    "..krrrrrrk..",
    ".krrrrrrrrk.",
    "kkwwwwwwwwkk",
    ".kwbbwwnnwk.",
    ".kwbbwwnnwk.",
    ".kwwwwwnnwk.",
    ".kkkkkkkkkk.",
  ]],
  cat: ["고양이", [
    ".kk......kk.",
    "kwwk....kwwk",
    "kwrwkkkkwrwk",
    "kwwwwwwwwwwk",
    "kwwkwwwwkwwk",
    "kwwkwwwwkwwk",
    "krwwwkkwwwrk",
    ".kwwwwwwwwk.",
    "..kkkkkkkk..",
  ]],
  coffee: ["커피", [
    "...w..w.....",
    "..w..w......",
    ".kkkkkkkk...",
    ".kwwwwwwkkk.",
    ".kwnnnnwk.k.",
    ".kwnnnnwk.k.",
    ".kwwwwwwkkk.",
    ".kwwwwwwk...",
    "..kkkkkk....",
    "kkkkkkkkkk..",
  ]],
  book: ["책", [
    ".kkkkkkkkk..",
    ".kpppppppdk.",
    ".kpyyyyypdk.",
    ".kpppppppdk.",
    ".kpyyyyppdk.",
    ".kpppppppdk.",
    ".kpppppppdk.",
    ".kwwwwwwwdk.",
    ".kpppppppkk.",
    "..kkkkkkkk..",
  ]],
  music: ["음악", [
    "....kkkkkkk.",
    "....kppppppk",
    "....kppppppk",
    "....kkkkkkpk",
    "....kp...kpk",
    "....kp...kpk",
    "..kkkp.kkkpk",
    ".kpppk.kpppk",
    ".kpppk.kpppk",
    "..kkk...kkk.",
  ]],
  video: ["영상", [
    "..k......k..",
    "...k....k...",
    ".kkkkkkkkkk.",
    "knnnnnnnnnnk",
    "knbbbbbbnonk",
    "knbbwbbbnnnk",
    "knbbwwbbnonk",
    "knbbbbbbnnnk",
    "knnnnnnnnnnk",
    ".kkkkkkkkkk.",
    "..kk....kk..",
  ]],
  cake: ["케이크", [
    ".....kr.....",
    "....krrk....",
    "..kkkkkkkk..",
    ".kwwwwwwwwk.",
    ".kwrwwrwwrk.",
    ".koooooooook",
    ".kyyyyyyyyk.",
    ".koooooooook",
    ".kkkkkkkkkk.",
  ]],
  bed: ["침대", [
    "k...........",
    "kk........k.",
    "kpk.kkkkkkk.",
    "kpkkppppppkk",
    "kwwkpppppppk",
    "kwwkpppppppk",
    "kkkkkkkkkkkk",
    "knnnnnnnnnnk",
    "kkk......kkk",
  ]],
  money: ["돈", [
    "...kkkkkk...",
    "..kyyyyyyk..",
    ".kyywwyyyok.",
    ".kywyyyyyok.",
    ".kyyyyyyyok.",
    ".kyyyyyyyok.",
    ".kyyyyyyook.",
    "..kyooooyk..",
    "...kkkkkk...",
  ]],
  heart: ["하트", [
    "..kkk..kkk..",
    ".krrrkkrrrk.",
    "krwwrrrrrrrk",
    "krwrrrrrrrrk",
    "krrrrrrrrrrk",
    ".krrrrrrrrk.",
    "..krrrrrrk..",
    "...krrrrk...",
    "....krrk....",
    ".....kk.....",
  ]],
  walk: ["산책", [
    "..kkkk......",
    ".kwwwwk.....",
    ".kwwwwkk....",
    ".kwwwwwwkkk.",
    ".krwwwwwwwwk",
    ".krrrrrrrrrk",
    ".kwwwwwwwwwk",
    "..kkkkkkkkk.",
  ]],
  diploma: ["졸업", [
    ".....kk.....",
    "...kkddkk...",
    ".kkddddddkk.",
    "kdddddddddyk",
    ".kkddddddkyk",
    "..kkkddkkkyk",
    "..kddkkddk.y",
    "..kddddddk.y",
    "...kkkkkk...",
  ]],
  star: ["별", [
    ".....kk.....",
    "....kyyk....",
    "....kyyk....",
    ".kkkkyykkkk.",
    "kyywyyyyyyyk",
    ".kyyyyyyyyk.",
    "..kyyyyyyk..",
    "..kyyyyyok..",
    ".kyyokkyyok.",
    ".kkk....kkk.",
  ]],
};
// The first match wins, so the more specific places come before the general ones.
const MATCH = [
  ["farm", /스듀|스타듀|농장|정원|식물/],
  ["game", /게임|플스|스위치|롤|닌텐도/],
  ["seaside", /오션|바다|여행|제주/],
  ["diploma", /졸업|학위|시험|합격/],
  ["cat", /고양이|냥/],
  ["coffee", /커피|카페|라떼|차 한/],
  ["book", /책|독서|만화|웹툰|소설/],
  ["music", /음악|노래|기타|합주|연주/],
  ["video", /영상|유튜브|영화|드라마|넷플/],
  ["cake", /케이크|간식|디저트|먹|치킨|빵/],
  ["bed", /낮잠|잠|눕|침대|쉬/],
  ["walk", /산책|걷|운동|러닝/],
  ["home", /집|자취|이사/],
  ["money", /돈|월급|저축|쇼핑|사기/],
  ["heart", /사랑|친구|가족|데이트/],
];
export const artNames = Object.keys(ART);
export const artLabel = (name) => ART[name][0];
export const autoArt = (text) => MATCH.find(([, words]) => words.test(text || ""))?.[0] || "star";

export function artSvg(name, size = 44) {
  const rows = (ART[name] || ART.star)[1];
  const top = Math.floor((12 - rows.length) / 2);
  const paths = {};
  rows.forEach((row, y) =>
    [...row].forEach((k, x) => {
      if (PALETTE[k]) paths[k] = (paths[k] || "") + `M${x} ${y + top}h1v1h-1z`;
    }),
  );
  return `<svg viewBox="0 0 12 12" width="${size}" height="${size}" shape-rendering="crispEdges" aria-hidden="true">${Object.entries(paths)
    .map(([k, d]) => `<path fill="${PALETTE[k]}" d="${d}"/>`)
    .join("")}</svg>`;
}

// A picked drawing, a photo reduced on the device, or the one that suits the text.
export const artOf = (text, picked, size) =>
  picked?.startsWith("data:image/png;base64,")
    ? `<img src="${esc(picked)}" width="${size}" height="${size}" alt="">`
    : artSvg(ART[picked] ? picked : autoArt(text), size);

// Quick answers to "what do you feel like doing?", each with its drawing and the kinds of
// text (see MATCH) that belong to it.
export const WANTS = [
  ["게임", ["game", "farm"], ["..kkkkkkkk..", ".kvvvvvvvvk.", "kvvwvvvvrvvk", "kvwwwvvvvvbk", "kvvwvvvvgvvk", "kvvvkkkkkvvk", "kvvk.....kvk", ".kk.......k."]],
  ["낮잠", ["bed"], ["......bbb.", ".......b..", "......bbb.", ".kkkkkk...", "kwwwwwwkk.", "kwwwwwwwwk", "kppppppppk", ".kkkkkkkk."]],
  ["유튜브", ["video"], [".kkkkkkkk.", "krrrrrrrrk", "krrrwrrrrk", "krrrwwrrrk", "krrrwwwrrk", "krrrwwrrrk", "krrrwrrrrk", ".kkkkkkkk."]],
  ["상상력", [], ["....kkkk....", "..kkwwwwkk..", ".kwwwwowwwk.", ".kwwwooowwk.", "kwwooooooowk", "kwwwooooowwk", ".kwwowwowwk.", "..kkkkkkkk.."]],
];
const WANT_INK = { k: "#1e1030", v: "#9b63d6", w: "#fff6fb", r: "#ff5f7e", b: "#8fd8ff", g: "#6fd3b0", p: "#ff9fcb", o: "#ffb84d" };
export const wantSvg = (rows) =>
  `<svg viewBox="0 0 ${rows[0].length} 8" width="${rows[0].length * 3}" height="24" shape-rendering="crispEdges" aria-hidden="true">${rows
    .flatMap((row, y) => [...row].map((k, x) => (WANT_INK[k] ? `<path fill="${WANT_INK[k]}" d="M${x} ${y}h1v1h-1z"/>` : "")))
    .join("")}</svg>`;
// The answer a text belongs to, or "" when it is something else.
export const wantOf = (text) => {
  const t = String(text || "").trim();
  if (!t) return "";
  const kind = autoArt(t);
  return (WANTS.find(([name]) => name === t) || WANTS.find(([, kinds]) => kinds.includes(kind)))?.[0] || "";
};

// The nine drawings of the plant, for the stages in pixel-plants.js.
export function plantImage(stage, full = false) {
  if (stage < 6) return stage + 1;
  return full || stage > 10 ? 9 : stage > 7 ? 8 : 7;
}

const FLOWER = ["..r..", ".rrr.", "rryrr", ".rrr.", "..r.."];
const HEART = [".oo.oo.", "orroryo", "orrrrro", ".orrro.", "..oro..", "...o..."].map((r) => r.replace("y", "w"));
const MARKS = { flower: [FLOWER, "#ff9fcb"], heart: [HEART, "#ff7eb6"] };
const markPath = (rows, key, x, y, s) =>
  rows.map((row, j) => [...row].map((k, i) => (k === key ? `M${x + i * s} ${y + j * s}h${s}v${s}h-${s}z` : "")).join("")).join("");

// A ring of square dots that fills clockwise. `marks` places drawings at parts of the
// way round (0 to 1); they colour in as the ring passes them.
export function ringSvg({ dots, size = 288, dot = 6, marks = [], mark = "flower" }) {
  const r = size / 2 - 16;
  const snap = (v) => Math.round(v / 2) * 2;
  const place = (part) => {
    const a = part * 2 * Math.PI - Math.PI / 2;
    return [size / 2 + Math.cos(a) * r, size / 2 + Math.sin(a) * r];
  };
  const near = (part) => marks.some((m) => Math.abs((((part - m + 1.5) % 1) - 0.5) * 2 * Math.PI * r) < 14);
  let out = "";
  for (let i = 0; i < dots; i++) {
    if (near(i / dots)) continue;
    const [x, y] = place(i / dots);
    out += `<rect data-at="${(i / dots).toFixed(4)}" x="${snap(x - dot / 2)}" y="${snap(y - dot / 2)}" width="${dot}" height="${dot}"/>`;
  }
  const [rows, colour] = MARKS[mark];
  const s = 3;
  for (const m of marks) {
    const [cx, cy] = place(m);
    const x = snap(cx - (rows[0].length * s) / 2);
    const y = snap(cy - (rows.length * s) / 2);
    out += `<g data-at="${m.toFixed(4)}"><path fill="#1e1030" d="${markPath(rows, "o", x, y, s)}"/><path class="mk" style="--k:${colour}" d="${markPath(rows, "r", x, y, s)}"/><path class="mk" style="--k:#fff" d="${markPath(rows, "w", x, y, s)}"/><path class="mk" style="--k:#ffe08a" d="${markPath(rows, "y", x, y, s)}"/></g>`;
  }
  return `<svg class="dots" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" aria-hidden="true">${out}</svg>`;
}

// Lights the first `part` of a ring. Touches the page only when a dot changes.
export function lightRing(svg, part) {
  if (!svg) return;
  const on = [...svg.children].filter((el) => part > 0 && Number(el.dataset.at) <= part).length;
  if (svg.dataset.on === String(on)) return;
  svg.dataset.on = String(on);
  for (const el of svg.children) el.classList.toggle("on", part > 0 && Number(el.dataset.at) <= part);
}

// One-colour drawings. They take the colour of the text around them.
const LINE_ART = {
  project_dev: ["#########", "#.......#", "#.......#", "#.......#", "#########", "...###...", ".#######."],
  profile_preference: ["....#....", "....#....", "...###...", "#########", "...###...", "....#....", "....#...."],
  work_study_goal: ["..#####..", ".#.....#.", "#..###..#", "#.#...#.#", "#.#.#.#.#", "#.#...#.#", "#..###..#", ".#.....#.", "..#####.."],
  health_medication: [".....###.", "....#####", "...######", "..#..####", ".#....##.", "#....#...", "#...#....", ".###....."],
  family_relationship: [".##...##.", "####.####", ".##...##.", ".........", "####.####", "####.####", "####.####"],
  finance: ["...###...", "....#....", "..#####..", ".#######.", "####.####", "###...###", "####.####", ".#######."],
  search: [".####....", "#....#...", "#....#...", "#....#...", "#....#...", ".#####...", ".....##..", "......##.", ".......##"],
  lost_purpose: ["..#####..", ".#.....#.", "#....##.#", "#...###.#", "#..###..#", "#.###...#", "#.##....#", ".#.....#.", "..#####.."],
  confidence_drop: ["...###...", ".#######.", "#########", "#########", ".........", "#..#..#..", ".........", ".#..#..#."],
  overwhelmed: ["..####...", ".########", ".........", ".########", ".........", "######...", ".........", "..######."],
  execution_barrier: ["#########", "#...#...#", "#########", "..#...#..", "#########", "#...#...#", "#########"],
  low_energy: ["..###....", ".#####...", ".#...#...", ".#...#...", ".#...#...", ".#####...", ".#####...", ".#####..."],
  shield: ["#########", "#.......#", "#...#...#", "#..###..#", "#...#...#", ".#.....#.", ".#.....#.", "..#...#..", "...###..."],
  talk: [".#######.", "#.......#", "#.#.#.#.#", "#.......#", ".#######.", "..##.....", ".#......."],
  other: ["#########", "#.......#", "#########", ".#.....#.", ".#.###.#.", ".#.....#.", ".#######."],
};
export const lineIcon = (name, dot = 3) => {
  const rows = LINE_ART[name] || LINE_ART.other;
  const d = rows.flatMap((row, y) => [...row].map((c, x) => (c === "#" ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return `<svg viewBox="0 0 9 ${rows.length}" width="${9 * dot}" height="${rows.length * dot}" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
};
