// The weather: one free request to Open-Meteo for where the owner is now.
import { placeName } from "./places.js";

const KEY = "weather.place";
const SEOUL = { latitude: "37.6", longitude: "127.0", name: "" };
let latest = 0;

const saved = () => {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "null");
    return p?.latitude && p?.longitude ? p : null;
  } catch {
    return null;
  }
};
// One decimal, about ten kilometres, is all that leaves this device. The name is found
// here, from the exact position, which is then forgotten.
const findPlace = () =>
  new Promise((done) => {
    if (!navigator.geolocation) return done(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude, longitude } }) =>
        done({ latitude: latitude.toFixed(1), longitude: longitude.toFixed(1), name: placeName(latitude, longitude) }),
      () => done(null),
      { timeout: 10000, maximumAge: 30 * 60000 },
    );
  });

// What the weather codes (WMO 4677) are called, and the drawing for each.
export function sky(code, night = false) {
  if (code == null || !Number.isFinite(Number(code))) return { text: "", art: "" };
  const c = Number(code);
  if (c <= 0) return { text: "맑음", art: night ? "moon" : "sun" };
  if (c === 1 || c === 2) return { text: "구름 조금", art: night ? "cloud" : "some" };
  if (c === 3) return { text: "흐림", art: "cloud" };
  if (c < 51) return { text: "안개", art: "cloud" };
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { text: "눈", art: "snow" };
  if (c >= 95) return { text: "천둥 번개", art: "rain" };
  return { text: c >= 80 ? "소나기" : "비", art: "rain" };
}

// A missing value stays missing: nothing here is filled in with a guess.
const whole = (n) => (n == null || !Number.isFinite(Number(n)) ? null : Math.round(Number(n)));
export function readForecast({ current, hourly, daily }) {
  if (whole(current?.temperature_2m) == null) throw Error("weather");
  const at = Math.max(0, (hourly?.time || []).findLastIndex((t) => t <= current.time));
  return {
    now: { ...sky(current.weather_code, current.is_day === 0), temp: whole(current.temperature_2m), feel: whole(current.apparent_temperature) },
    hours: (hourly?.time || []).slice(at, at + 24).map((time, i) => ({
      hour: Number(time.slice(11, 13)),
      temp: i ? whole(hourly.temperature_2m?.[at + i]) : whole(current.temperature_2m),
      wet: whole(hourly.precipitation_probability?.[at + i]),
      ...sky(i ? hourly.weather_code?.[at + i] : current.weather_code, (i ? hourly.is_day?.[at + i] : current.is_day) === 0),
    })),
    days: (daily?.time || []).map((date, i) => ({
      date,
      min: whole(daily.temperature_2m_min?.[i]),
      max: whole(daily.temperature_2m_max?.[i]),
      wet: whole(daily.precipitation_probability_max?.[i]),
      ...sky(daily.weather_code?.[i]),
    })),
  };
}

// The phone asks for permission, so the place is first read when the owner opens the
// weather (`ask`). The last place is kept on this device only.
export async function readWeather(ask) {
  const mine = ++latest;
  const last = saved();
  const found = ask || last ? await findPlace() : null;
  if (mine !== latest) return null;
  if (found) {
    try {
      localStorage.setItem(KEY, JSON.stringify(found));
    } catch {}
  }
  const place = found || last || SEOUL;
  const query = new URLSearchParams({
    latitude: place.latitude,
    longitude: place.longitude,
    current: "temperature_2m,apparent_temperature,weather_code,is_day",
    hourly: "temperature_2m,weather_code,precipitation_probability,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: "Asia/Seoul",
    forecast_days: "7",
  });
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw Error("weather");
    const forecast = readForecast(await res.json());
    if (mine !== latest) return null;
    return { ...forecast, name: place.name, from: found ? "here" : last ? "last" : "seoul" };
  } catch {
    return mine === latest ? { failed: true } : null;
  }
}

const COLORS = { y: "#ffe08a", w: "#f4eef8", W: "#b9a8cc", b: "#7fb2f0" };
const CLOUD = ["....www.....", "..wwwwwww...", ".wwwwwwwwww.", "wwwwwwwwwwww", ".WWWWWWWWWW."];
const ART = {
  sun: [".....y......", ".y...y...y..", "..y.....y...", "....yyy.....", "...yywyy....", "yy.yyyyy.yy.", "...yyyyy....", "....yyy.....", "..y.....y...", ".y...y...y..", ".....y......"],
  moon: ["....yyyy....", "...yyy......", "..yyy.......", "..yyy.......", "..yyyy......", "..yyyyy...y.", "...yyyyyyyy.", "....yyyyyy..", "......yy...."],
  cloud: ["............", "....www.....", "...wwwww....", "..wwwwwwww..", ".wwwwwwwwww.", "wwwwwwwwwwww", "wWWWWWWWWWWw", ".WWWWWWWWWW."],
  some: ["......y..y..", ".......yyy..", "...www.yyyyy", "..wwwwwyyy..", ".wwwwwwwwy..", "wwwwwwwwwww.", "wWWWWWWWWWw.", ".WWWWWWWWW.."],
  rain: [...CLOUD, "..b..b..b...", "..b..b..b...", ".b..b..b....", ".b..b..b...."],
  snow: [...CLOUD, "..w...w...w.", "............", "....w...w...", "..w...w...w."],
};
function icon({ art, text }, size) {
  if (!art) return `<i style="width:${size}px;height:${size}px"></i>`;
  const top = Math.floor((12 - ART[art].length) / 2);
  const paths = {};
  ART[art].forEach((row, y) => {
    for (const { 0: run, index } of row.matchAll(/(\w)\1*/g)) paths[run[0]] = `${paths[run[0]] || ""}M${index} ${y + top}h${run.length}v1h-${run.length}z`;
  });
  return `<svg viewBox="0 0 12 12" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="${text}">${Object.entries(paths)
    .map(([c, d]) => `<path fill="${COLORS[c]}" d="${d}"/>`)
    .join("")}</svg>`;
}
const PIN = `<svg viewBox="0 0 8 10" width="13" height="16" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="M2 0h4v1h1v1h1v3H7v2H6v1H5v2H3V8H2V7H1V5H0V2h1V1h1zM3 3v2h2V3z" fill-rule="evenodd"/></svg>`;
const degree = (n) => (n == null ? "-" : `${n}°`);
const chance = (n) => (n >= 20 ? `${n}%` : "");

export function weatherHtml({ now, hours, days, name, from }) {
  const known = days.filter((d) => d.min != null && d.max != null);
  const low = Math.min(...known.map((d) => d.min));
  const span = Math.max(...known.map((d) => d.max)) - low || 1;
  const bar = (d) => (known.includes(d) ? `<u style="left:${((d.min - low) / span) * 100}%;right:${100 - ((d.max - low) / span) * 100}%"></u>` : "");
  const label = (d, i) => (i === 0 ? "오늘" : i === 1 ? "내일" : `${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8))} ${"일월화수목금토"[new Date(d.date).getUTCDay()]}`);
  const detail = [now.feel == null ? "" : `체감 ${now.feel}°`, days[0]?.min == null ? "" : `최저 ${days[0].min}°`, days[0]?.max == null ? "" : `최고 ${days[0].max}°`];
  return (
    `<div class="wx-now">${icon(now, 64)}<b>${now.temp}°</b><p>${now.text}<small>${detail.filter(Boolean).join(", ")}</small></p></div>` +
    (from === "seoul"
      ? `<button type="button" class="wx-at" data-locate>${PIN}서울 기준, 위치 켜기</button>`
      : `<p class="wx-at">${PIN}${from === "here" ? "지금 있는 곳" : "마지막으로 있던 곳"}${name ? `, ${name}` : ""}</p>`) +
    `<div class="wx-hours" tabindex="0" role="group" aria-label="시간별 날씨">${hours
      .map((h, i) => `<div${i && !h.hour ? ' class="next"' : ""}><small>${!i ? "지금" : h.hour ? `${h.hour}시` : "내일"}</small>${icon(h, 30)}<em>${chance(h.wet)}</em><b>${degree(h.temp)}</b></div>`)
      .join("")}</div>` +
    `<div class="wx-days">${days
      .map((d, i) => `<div><span>${label(d, i)}</span>${icon(d, 26)}<em>${chance(d.wet)}</em><b>${degree(d.min)}</b><i>${bar(d)}</i><b>${degree(d.max)}</b></div>`)
      .join("")}</div>`
  );
}
